/**
 * Capture-pack storage on the Host.
 *
 * Every pack lives under `$DSH_HOME/redline/<id>/` (default `~/.dsh`), created
 * with 0700 and files written 0600. Files are written to a temporary path and
 * renamed atomically. Capture ids come only from the Host; a client names a
 * capture and the path is resolved from the validated id, so no request can
 * escape the root.
 * @module dsh-redline/host/store
 */
import { randomBytes } from 'node:crypto'
import type { MarkRecord } from '../shared/types.ts'
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

/** Directory name under `$DSH_HOME` that owns all Redline files. */
const ROOT_NAME = 'redline'

/** Capture id format minted by the Host: `cap_YYYYMMDD_HHmm_xxxx`. */
const CAPTURE_ID = /^cap_(\d{8})_(\d{4})_([0-9a-f]{4})$/u

/** Schema version of the M0 manifest. */
export const MANIFEST_VERSION = 1

/** Resolve the Redline root from the environment at call time. */
export function redlineRoot(): string {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, ROOT_NAME)
}

/** Whether a string is a Host-minted capture id. */
export function isCaptureId(value: unknown): value is string {
  return typeof value === 'string' && CAPTURE_ID.test(value)
}

/** The capture's directory name (timestamp + suffix, no `cap_` prefix). */
export function captureDirName(captureId: string): string {
  const match = CAPTURE_ID.exec(captureId)
  if (match === null) throw new Error(`invalid capture id: ${String(captureId)}`)
  return `${match[1]}-${match[2]}-${match[3]}`
}

/** Absolute directory of one capture. */
export function captureDir(captureId: string): string {
  return join(redlineRoot(), captureDirName(captureId))
}

/** Format the local calendar stamp used in a capture id. */
function stamp(date: Date): { day: string; time: string } {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return {
    day: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`,
    time: `${pad(date.getHours())}${pad(date.getMinutes())}`,
  }
}

/** Mint a capture id whose directory does not exist yet. */
export async function mintCaptureId(now = new Date()): Promise<string> {
  const { day, time } = stamp(now)
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const id = `cap_${day}_${time}_${randomBytes(2).toString('hex')}`
    try {
      await stat(captureDir(id))
    } catch {
      return id
    }
  }
  throw new Error('cannot mint a unique capture id')
}

/** Manifest written for an M0 capture. */
export interface CaptureManifest {
  readonly schemaVersion: number
  readonly captureId: string
  readonly status: 'recording' | 'recorded' | 'finalizing' | 'ready' | 'injected' | 'failed'
  readonly createdAt: string
  readonly sessionId?: string
  readonly documentId?: string
  readonly documentRevision?: string
  readonly error?: string | undefined
  readonly durationMs?: number
  readonly marks?: number
  readonly warnings?: readonly string[]
}

/** Monotonic capture start kept in memory; lost on Host restart (audit falls back). */
interface CaptureClock {
  readonly hostPerfStart: number
  readonly wallStart: number
}

const clocks = new Map<string, CaptureClock>()

/** Monotonic start of an open capture in this Host process, or undefined after restart. */
export function captureClock(captureId: string): CaptureClock | undefined {
  return clocks.get(captureId)
}

/** Write a JSON file through a sibling temp path and rename it into place. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tmp = `${path}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, path)
}

/** Create the capture directory and write its initial manifest. */
export async function beginCapture(input: {
  readonly sessionId?: string
  readonly documentId?: string
  readonly documentRevision?: string
  readonly now?: Date
} = {}): Promise<BeginCaptureOutcome> {
  const now = input.now ?? new Date()
  const captureId = await mintCaptureId(now)
  const dir = captureDir(captureId)
  await mkdir(redlineRoot(), { recursive: true, mode: 0o700 })
  await mkdir(dir, { mode: 0o700 })
  const hostPerfStart = performance.now()
  clocks.set(captureId, { hostPerfStart, wallStart: now.getTime() })
  const manifest: CaptureManifest = {
    schemaVersion: MANIFEST_VERSION,
    captureId,
    status: 'recording',
    createdAt: now.toISOString(),
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.documentId === undefined ? {} : { documentId: input.documentId }),
    ...(input.documentRevision === undefined ? {} : { documentRevision: input.documentRevision }),
  }
  await writeJsonAtomic(join(dir, 'manifest.json'), manifest)
  return { captureId, dir, startedAtWallMs: now.getTime(), startedAtMonoMs: hostPerfStart }
}

/** Result of opening a capture. */
export interface BeginCaptureOutcome {
  readonly captureId: string
  readonly dir: string
  readonly startedAtWallMs: number
  readonly startedAtMonoMs: number
}

/** Path of one uploaded chunk inside a capture directory. */
function chunkPath(captureId: string, index: number): string {
  if (!Number.isInteger(index) || index < 0 || index > 9999) throw new Error(`invalid chunk index: ${String(index)}`)
  return join(captureDir(captureId), `audio.wav.part-${String(index).padStart(4, '0')}`)
}

/**
 * Store one decoded WAV chunk.
 * @returns the decoded byte length.
 */
export async function storeChunk(captureId: string, index: number, bytes: Buffer): Promise<number> {
  const dir = captureDir(captureId)
  await stat(dir)
  const target = chunkPath(captureId, index)
  const tmp = `${target}.tmp`
  await writeFile(tmp, bytes, { mode: 0o600 })
  await rename(tmp, target)
  return bytes.length
}

/**
 * Concatenate the uploaded chunks into `audio.wav` and mark the manifest recorded.
 * @returns the total audio byte length.
 */
export async function finishCapture(captureId: string, chunkCount: number): Promise<number> {
  if (!Number.isInteger(chunkCount) || chunkCount < 0 || chunkCount > 10000) {
    throw new Error(`invalid chunk count: ${String(chunkCount)}`)
  }
  const dir = captureDir(captureId)
  const audioPath = join(dir, 'audio.wav')
  const tmp = join(dir, 'audio.wav.tmp')
  const handle = await open(tmp, 'w', 0o600)
  let total = 0
  try {
    for (let index = 0; index < chunkCount; index += 1) {
      const bytes = await readFile(chunkPath(captureId, index))
      await handle.write(bytes)
      total += bytes.length
    }
  } finally {
    await handle.close()
  }
  await rename(tmp, audioPath)
  for (let index = 0; index < chunkCount; index += 1) {
    await rm(chunkPath(captureId, index), { force: true })
  }
  const manifestPath = join(dir, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as CaptureManifest
  await writeJsonAtomic(manifestPath, { ...manifest, status: 'recorded' })
  return total
}

/** Remove a capture directory (cancel or cleanup). Only a Host-minted id resolves a path. */
export async function cancelCapture(captureId: string): Promise<void> {
  clocks.delete(captureId)
  await rm(captureDir(captureId), { recursive: true, force: true })
}

/** Read the manifest of one capture. */
export async function readManifest(captureId: string): Promise<CaptureManifest> {
  return JSON.parse(await readFile(join(captureDir(captureId), 'manifest.json'), 'utf8')) as CaptureManifest
}

/** Merge fields into the manifest atomically and return the new value. */
export async function patchManifest(captureId: string, patch: Partial<CaptureManifest>): Promise<CaptureManifest> {
  const next = { ...(await readManifest(captureId)), ...patch }
  await writeJsonAtomic(join(captureDir(captureId), 'manifest.json'), next)
  return next
}

/** Read `marks.json` of one capture (empty when no mark landed yet). */
export async function readMarks(captureId: string): Promise<MarkRecord[]> {
  try {
    return JSON.parse(await readFile(join(captureDir(captureId), 'marks.json'), 'utf8')) as MarkRecord[]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** Replace `marks.json` atomically. */
export async function writeMarks(captureId: string, marks: readonly MarkRecord[]): Promise<void> {
  await writeJsonAtomic(join(captureDir(captureId), 'marks.json'), marks)
}

/** Write a UTF-8 file inside the capture directory atomically. */
export async function writeCaptureFile(captureId: string, name: string, content: string): Promise<void> {
  const target = join(captureDir(captureId), name)
  const tmp = `${target}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, content, { mode: 0o600 })
  await rename(tmp, target)
}

/** Absolute path of a pack-relative file inside the capture directory. */
export function captureFilePath(captureId: string, relative: string): string {
  return join(captureDir(captureId), relative)
}

/** Remove one file inside the capture directory (missing is fine). */
export async function removeCaptureFile(captureId: string, relative: string): Promise<void> {
  await rm(captureFilePath(captureId, relative), { force: true })
}

/** Retention: ordinary packs live 7 days, failed half-packs 24 hours. */
export const TTL_MS = 7 * 24 * 60 * 60 * 1000
export const FAILED_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Delete expired packs under the Redline root. Only host-minted capture
 * directory names are touched; other files are left alone.
 * @returns the deleted directory names.
 */
export async function cleanupExpired(now = new Date(), root = redlineRoot()): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const removed: string[] = []
  for (const name of entries) {
    if (!/^\d{8}-\d{4}-[0-9a-f]{4}$/.test(name)) continue
    const dir = join(root, name)
    let createdMs: number | undefined
    let status: string | undefined
    try {
      const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as CaptureManifest
      createdMs = Date.parse(manifest.createdAt)
      status = manifest.status
    } catch {
      const info = await stat(dir).catch(() => undefined)
      if (info === undefined) continue
      createdMs = info.mtimeMs
    }
    if (createdMs === undefined || Number.isNaN(createdMs)) continue
    const age = now.getTime() - createdMs
    const ttl = status === 'failed' ? FAILED_TTL_MS : TTL_MS
    if (age > ttl) {
      await rm(dir, { recursive: true, force: true })
      removed.push(name)
    }
  }
  return removed
}

/** Statuses left behind when the Host exits before a capture finished. */
const INCOMPLETE_STATUSES: ReadonlySet<string> = new Set(['recording', 'recorded', 'finalizing'])

/**
 * Startup recovery: packs interrupted by an app exit become `failed` (kept for
 * the 24 h failed TTL, never injectable automatically). Only Host-minted
 * directories are touched.
 * @returns the capture directory names marked failed.
 */
export async function recoverIncomplete(root = redlineRoot()): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const marked: string[] = []
  for (const name of entries) {
    if (!/^\d{8}-\d{4}-[0-9a-f]{4}$/.test(name)) continue
    const dir = join(root, name)
    const manifestPath = join(dir, 'manifest.json')
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as CaptureManifest
      if (!INCOMPLETE_STATUSES.has(manifest.status)) continue
      const next: CaptureManifest = {
        ...manifest,
        status: 'failed',
        error: '应用在捕获完成前退出，未完成的捕获包已标记为 failed',
      }
      await writeJsonAtomic(manifestPath, next)
      marked.push(name)
    } catch { /* missing or malformed manifest: leave untouched */ }
  }
  return marked
}
