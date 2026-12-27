/**
 * Finalizer and mark pipeline of a capture on the Host.
 *
 * Marks arrive one at a time while recording; each one gets a number, a
 * keyframe screenshot of the DSH Patent window (best effort) and an entry in
 * `marks.json`. Finishing concatenates the uploaded audio, transcribes it in
 * fixed windows, writes `transcript.json` and `summary.md`, and only then flips
 * the manifest to `ready`. Any failure marks the pack `failed` and is thrown;
 * a failed pack is never injectable.
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import type {
  FinishCaptureResult, MarkInput, MarkRecord, MarkType, NormalizedBox, NormalizedPoint, TranscriptWindow,
} from '../shared/types.ts'
import { buildBrief } from './brief.ts'
import { captureMainWindow } from './helper.ts'
import {
  captureClock, captureDir, finishCapture, patchManifest, readManifest, readMarks, removeCaptureFile, writeCaptureFile, writeMarks,
} from './store.ts'
import { transcribeWav, WINDOW_SECONDS, type SpeechServiceLike } from './transcribe.ts'
import { WAV_SAMPLE_RATE } from './wav.ts'

const MARK_TYPES: ReadonlySet<string> = new Set<MarkType>(['pen', 'arrow', 'region', 'highlight'])

/** Allowed |mark.tMs - host receive time| before a timing warning is recorded (PLAN Q10). */
export const ARRIVAL_TOLERANCE_MS = 2000

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validPoint(value: unknown): value is NormalizedPoint {
  if (value === null || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return finite(p['x']) && finite(p['y'])
}

function validBox(value: unknown): value is NormalizedBox {
  if (value === null || typeof value !== 'object') return false
  const b = value as Record<string, unknown>
  return finite(b['x']) && finite(b['y']) && finite(b['w']) && finite(b['h'])
}

/** Validate and normalize a mark the Client submitted. */
export function validateMarkInput(value: unknown): MarkInput {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('mark must be an object')
  const raw = value as Record<string, unknown>
  if (typeof raw['type'] !== 'string' || !MARK_TYPES.has(raw['type'])) throw new Error('invalid mark type')
  if (!finite(raw['tMs']) || raw['tMs'] < 0) throw new Error('invalid mark tMs')
  if (raw['endMs'] !== undefined && (!finite(raw['endMs']) || raw['endMs'] < raw['tMs'])) throw new Error('invalid mark endMs')
  if (!validBox(raw['bbox'])) throw new Error('invalid mark bbox')
  let points: NormalizedPoint[] | undefined
  if (raw['points'] !== undefined) {
    if (!Array.isArray(raw['points']) || raw['points'].length > 2000 || !raw['points'].every(validPoint)) {
      throw new Error('invalid mark points')
    }
    points = raw['points'].map(p => ({ x: p.x, y: p.y }))
  }
  let anchor: MarkInput['anchor']
  if (raw['anchor'] !== undefined && raw['anchor'] !== null) {
    if (typeof raw['anchor'] !== 'object' || Array.isArray(raw['anchor'])) throw new Error('invalid mark anchor')
    const a = raw['anchor'] as Record<string, unknown>
    const pick = (key: string, max: number): string | undefined =>
      typeof a[key] === 'string' ? (a[key] as string).slice(0, max) : undefined
    const anchorValue: { text?: string; selector?: string; paragraphId?: string; claimNumber?: number; documentRevision?: string } = {}
    const text = pick('text', 500)
    const selector = pick('selector', 500)
    const paragraphId = pick('paragraphId', 120)
    const documentRevision = pick('documentRevision', 120)
    if (text !== undefined) anchorValue.text = text
    if (selector !== undefined) anchorValue.selector = selector
    if (paragraphId !== undefined) anchorValue.paragraphId = paragraphId
    if (documentRevision !== undefined) anchorValue.documentRevision = documentRevision
    if (finite(a['claimNumber']) && a['claimNumber'] > 0) anchorValue.claimNumber = Math.floor(a['claimNumber'])
    anchor = anchorValue
  }
  let viewport: MarkInput['viewport']
  if (raw['viewport'] !== undefined && raw['viewport'] !== null) {
    if (typeof raw['viewport'] !== 'object' || Array.isArray(raw['viewport'])) throw new Error('invalid mark viewport')
    const v = raw['viewport'] as Record<string, unknown>
    const keys = ['width', 'height', 'dpr', 'scrollX', 'scrollY', 'contentWidth', 'contentHeight'] as const
    if (!keys.every(k => finite(v[k]))) throw new Error('invalid mark viewport')
    viewport = {
      width: v.width as number, height: v.height as number, dpr: v.dpr as number,
      scrollX: v.scrollX as number, scrollY: v.scrollY as number,
      contentWidth: v.contentWidth as number, contentHeight: v.contentHeight as number,
    }
  }
  const bbox = raw['bbox'] as NormalizedBox
  return {
    type: raw['type'] as MarkType,
    tMs: Math.round(raw['tMs']),
    ...(raw['endMs'] === undefined ? {} : { endMs: Math.round(raw['endMs']) }),
    bbox: { x: bbox.x, y: bbox.y, w: bbox.w, h: bbox.h },
    ...(points === undefined ? {} : { points }),
    ...(anchor === undefined ? {} : { anchor }),
    ...(viewport === undefined ? {} : { viewport }),
  }
}

/** Append a timing warning to the manifest without overwriting other fields. */
async function addWarning(captureId: string, warning: string): Promise<void> {
  const manifest = await readManifest(captureId)
  const existing = manifest.warnings ?? []
  if (existing.includes(warning)) return
  await patchManifest(captureId, { warnings: [...existing, warning] })
}

/** Append one mark, capture its keyframe, and persist `marks.json`. */
export async function addMark(captureId: string, input: MarkInput): Promise<MarkRecord> {
  const marks = await readMarks(captureId)
  const no = marks.length + 1
  const id = `m_${String(no).padStart(2, '0')}_${randomBytes(2).toString('hex')}`
  const frame = `mark-${String(no).padStart(2, '0')}.png`
  const clock = captureClock(captureId)
  const receivedAtMs = clock === undefined ? undefined : Math.round(performance.now() - clock.hostPerfStart)
  if (receivedAtMs !== undefined) {
    const anchorMs = input.endMs ?? input.tMs
    const drift = receivedAtMs - anchorMs
    if (Math.abs(drift) > ARRIVAL_TOLERANCE_MS) {
      await addWarning(captureId, `标记 #${String(no)} 时间超容差 ${String(drift)} ms（标记完成 ${String(anchorMs)}，Host 到达 ${String(receivedAtMs)}）`).catch(() => undefined)
    }
  }
  const base: MarkRecord = {
    ...input, id, no,
    ...(receivedAtMs === undefined ? {} : { receivedAtMs }),
  }
  let record: MarkRecord = base
  try {
    const captured = await captureMainWindow(`${captureDir(captureId)}/frames/${frame}`, clock?.hostPerfStart)
    record = {
      ...base, frame,
      ...(captured.frameTMs === undefined ? {} : { frameTMs: captured.frameTMs }),
      frameLatencyMs: captured.latencyMs,
    }
  } catch (error) {
    record = { ...base, frameError: error instanceof Error ? error.message : String(error) }
  }
  marks.push(record)
  await writeMarks(captureId, marks)
  return record
}

/** Undo the last mark of an open capture, deleting its keyframe. */
export async function undoLastMark(captureId: string): Promise<string | null> {
  const marks = await readMarks(captureId)
  const last = marks.pop()
  if (last === undefined) return null
  await writeMarks(captureId, marks)
  if (last.frame !== undefined) await removeCaptureFile(captureId, `frames/${last.frame}`)
  return last.id
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Finish a capture: join audio, transcribe in windows, write the briefing and
 * mark the pack `ready`. Throws after marking the pack `failed` on any error.
 */
export async function finalizeCapture(
  captureId: string,
  chunkCount: number,
  speech: SpeechServiceLike | undefined,
  signal?: AbortSignal,
  onProgress?: (step: string, done: number, total: number) => void,
): Promise<FinishCaptureResult> {
  await finishCapture(captureId, chunkCount)
  return finalizeExisting(captureId, speech, signal, onProgress)
}

/** Retry finalizing a pack whose audio.wav already exists (marks and audio kept). */
export async function retryFinalize(
  captureId: string,
  speech: SpeechServiceLike | undefined,
  signal?: AbortSignal,
  onProgress?: (step: string, done: number, total: number) => void,
): Promise<FinishCaptureResult> {
  return finalizeExisting(captureId, speech, signal, onProgress)
}

/** Transcribe the existing audio.wav, write briefing files and flip the manifest to ready. */
async function finalizeExisting(
  captureId: string,
  speech: SpeechServiceLike | undefined,
  signal?: AbortSignal,
  onProgress?: (step: string, done: number, total: number) => void,
): Promise<FinishCaptureResult> {
  await patchManifest(captureId, { status: 'finalizing', error: undefined })
  try {
    const manifest = await readManifest(captureId)
    const wav = await readFile(`${captureDir(captureId)}/audio.wav`)
    const durationMs = Math.round(Math.max(0, wav.length - 44) / 2 / WAV_SAMPLE_RATE * 1000)
    if (speech === undefined) throw new Error('DSH 语音转写服务不可用（speechToText 未挂载）')
    const abort = signal ?? AbortSignal.timeout(Math.max(120_000, durationMs * 2))
    const { windows, provider } = await transcribeWav(wav, speech, abort, (done, total) => onProgress?.('transcribe', done, total))
    onProgress?.('brief', 0, 1)
    const marks = await readMarks(captureId)
    const brief = buildBrief({
      captureId,
      dir: captureDir(captureId),
      durationMs,
      marks,
      transcript: windows,
      provider,
      ...(manifest.documentId === undefined ? {} : { documentId: manifest.documentId }),
      ...(manifest.documentRevision === undefined ? {} : { documentRevision: manifest.documentRevision }),
      ...(manifest.sessionId === undefined ? {} : { sessionId: manifest.sessionId }),
    })
    await writeCaptureFile(captureId, 'transcript.json', `${JSON.stringify({ provider, windows }, null, 2)}\n`)
    await writeCaptureFile(captureId, 'summary.md', `${brief}\n`)
    await patchManifest(captureId, { status: 'ready', durationMs, marks: marks.length, error: undefined })
    onProgress?.('brief', 1, 1)
    const transcript: TranscriptWindow[] = windows
    return {
      ok: true, audioBytes: wav.length, captureId, dir: captureDir(captureId), durationMs, marks, transcript, provider,
      summary: brief, brief,
    }
  } catch (error) {
    const message = messageOf(error)
    await patchManifest(captureId, { status: 'failed', error: message }).catch(() => undefined)
    throw new Error(`生成捕获包失败（未注入任何内容）：${message}`)
  }
}

/** Mark a ready pack as injected (called by the Client after a successful insertQuote). */
export async function markInjected(captureId: string): Promise<void> {
  const manifest = await readManifest(captureId)
  if (manifest.status === 'ready' || manifest.status === 'injected') {
    await patchManifest(captureId, { status: 'injected' })
  }
}

export const TRANSCRIBE_WINDOW_SECONDS = WINDOW_SECONDS
export { captureDir }
