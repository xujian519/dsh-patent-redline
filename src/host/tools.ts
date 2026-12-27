/**
 * Agent tools `redline_inspect` and `redline_zoom`.
 *
 * Both accept only a Host-minted `captureId` (and an internal mark id for
 * zoom); paths are resolved from the validated id inside `$DSH_HOME/redline/`
 * and never from a caller-supplied path. Keyframes are returned as durable
 * image attachments so the model receives them as image content blocks.
 */
import { readFile, stat } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { MarkRecord, TranscriptWindow } from '../shared/types.ts'
import { captureDir, captureFilePath, isCaptureId, readManifest, readMarks } from './store.ts'

/** Minimal slice of `ctx.tools` needed to register a definition. */
interface ToolsLike {
  register(tool: Record<string, unknown>): () => void
}

/** Minimal slice of `ctx.attachments` needed to persist an image block. */
interface AttachmentsLike {
  saveImage(input: { data: Uint8Array; mediaType: 'image/png'; name: string }): Promise<{
    attachmentId: string
    mediaType: 'image/png'
    bytes: number
    width: number
    height: number
    name?: string
  }>
}

const MARK_ID = /^m_\d{2,}_[0-9a-f]{4}$/u
const FRAME_NAME = /^mark-\d{2,}\.png$/u

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read a capture's manifest and marks, giving the expired/missing message the plan requires. */
async function loadCapture(captureId: string): Promise<{ manifest: Awaited<ReturnType<typeof readManifest>>; marks: MarkRecord[] }> {
  if (!isCaptureId(captureId)) throw new Error('无效的 captureId')
  try {
    await stat(captureDir(captureId))
    const manifest = await readManifest(captureId)
    const marks = await readMarks(captureId)
    return { manifest, marks }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`原始捕获不存在或已过期（captureId：${captureId}）`)
    }
    throw error
  }
}

function readTranscriptWindows(captureId: string): Promise<TranscriptWindow[]> {
  return readFile(captureFilePath(captureId, 'transcript.json'), 'utf8')
    .then(text => (JSON.parse(text) as { windows?: TranscriptWindow[] }).windows ?? [])
    .catch(() => [])
}

function markSummary(mark: MarkRecord): Record<string, unknown> {
  return {
    id: mark.id,
    no: mark.no,
    type: mark.type,
    tMs: mark.tMs,
    bbox: mark.bbox,
    ...(mark.anchor === undefined ? {} : { anchor: mark.anchor }),
    ...(mark.frame === undefined ? {} : { frame: `frames/${mark.frame}` }),
    ...(mark.frameError === undefined ? {} : { frameError: mark.frameError }),
  }
}

/** Build the plain ToolDefinition for `redline_inspect`. */
export function inspectToolDefinition(): Record<string, unknown> {
  return {
    name: 'redline_inspect',
    description: '读取一次红线捕获（Redline capture）的概要、编号标记清单、锚定信息与分段转写文本。'
      + '只接受 captureId；关键帧图片用 redline_zoom 按标记 id 读取。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['captureId'],
      properties: {
        captureId: { type: 'string', description: 'Host 生成的捕获 id，例如 cap_20261227_1500_abcd' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          captureId: { type: 'string' },
          status: { type: 'string' },
          durationMs: { type: 'number' },
          marks: { type: 'array' },
          transcript: { type: 'array' },
        },
      },
      render: (_args: unknown, value: Record<string, unknown>) => {
        const marks = (value['marks'] as Record<string, unknown>[] | undefined) ?? []
        const transcript = (value['transcript'] as TranscriptWindow[] | undefined) ?? []
        const lines: string[] = []
        lines.push(`红线捕获 ${String(value['captureId'])} · 状态 ${String(value['status'])} · 时长 ${String(value['durationMs'] ?? '?')} ms`)
        lines.push(`标记 ${String(marks.length)} 处：`)
        for (const mark of marks) {
          const anchor = mark['anchor'] as { text?: string; claimNumber?: number } | undefined
          const frame = mark['frame'] !== undefined ? String(mark['frame']) : `缺失（${String(mark['frameError'] ?? '未抓取')}）`
          lines.push(`- ${String(mark['id'])} #${String(mark['no'])} ${String(mark['type'])} @${String(mark['tMs'])}ms `
            + `锚点：${anchor?.text ?? '（无文本锚点）'} · 关键帧：${frame}`)
        }
        lines.push('转写窗口：')
        for (const w of transcript) {
          lines.push(`- [${String(w.startMs)}–${String(w.endMs)}ms] ${w.text}`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    isConcurrencySafe: () => true,
    host: 'independent',
    async execute(args: { captureId?: unknown }): Promise<unknown> {
      if (typeof args.captureId !== 'string') throw new Error('captureId 必须是字符串')
      const { manifest, marks } = await loadCapture(args.captureId)
      const transcript = await readTranscriptWindows(args.captureId)
      return {
        captureId: manifest.captureId,
        status: manifest.status,
        createdAt: manifest.createdAt,
        durationMs: manifest.durationMs ?? null,
        documentId: manifest.documentId ?? null,
        documentRevision: manifest.documentRevision ?? null,
        marks: marks.map(markSummary),
        transcript,
      }
    },
  }
}

/** Build the plain ToolDefinition for `redline_zoom`. */
export function zoomToolDefinition(ctx: Context): Record<string, unknown> {
  return {
    name: 'redline_zoom',
    description: '按 captureId 与标记内部 id 读取该标记的关键帧截图（PNG 图片）及对应锚点、时间、转写窗口。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['captureId', 'markId'],
      properties: {
        captureId: { type: 'string', description: 'Host 生成的捕获 id' },
        markId: { type: 'string', description: 'redline_inspect 返回的标记内部 id，例如 m_01_ab12' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          captureId: { type: 'string' },
          mark: { type: 'object' },
          image: { type: 'object' },
        },
      },
      render: (_args: unknown, value: Record<string, unknown>) => {
        const mark = (value['mark'] as Record<string, unknown> | undefined) ?? {}
        const anchor = mark['anchor'] as { text?: string } | undefined
        const text = `红线关键帧 ${String(value['captureId'])} · 标记 ${String(mark['id'])} #${String(mark['no'])} `
          + `${String(mark['type'])} @${String(mark['tMs'])}ms · 锚点：${anchor?.text ?? '（无文本锚点）'} `
          + `（关键帧为标记结束时刻抓取的当前窗口截图，非精确历史帧）`
        const blocks: Record<string, unknown>[] = [{ type: 'text', text }]
        const image = value['image'] as Record<string, unknown> | undefined
        if (image !== undefined) blocks.push({ type: 'image', attachment: image })
        return blocks
      },
    },
    isConcurrencySafe: () => true,
    host: 'independent',
    async execute(args: { captureId?: unknown; markId?: unknown }): Promise<unknown> {
      if (typeof args.captureId !== 'string') throw new Error('captureId 必须是字符串')
      if (typeof args.markId !== 'string' || !MARK_ID.test(args.markId)) throw new Error('无效的 markId')
      const { manifest, marks } = await loadCapture(args.captureId)
      const mark = marks.find(m => m.id === args.markId)
      if (mark === undefined) throw new Error(`捕获 ${args.captureId} 中不存在标记 ${args.markId}`)
      if (mark.frame === undefined || !FRAME_NAME.test(mark.frame)) {
        throw new Error(`标记 ${mark.id} 没有可用关键帧（${mark.frameError ?? '未抓取'}）`)
      }
      const framePath = captureFilePath(args.captureId, `frames/${mark.frame}`)
      let data: Buffer
      try {
        data = await readFile(framePath)
      } catch {
        throw new Error(`原始捕获不存在或已过期：关键帧 ${mark.frame} 已不可读`)
      }
      const attachments = ctx.get('attachments') as AttachmentsLike | undefined
      if (attachments === undefined) throw new Error('DSH 附件服务不可用，无法把关键帧交给模型')
      const ref = await attachments.saveImage({ data, mediaType: 'image/png', name: mark.frame })
      const image = {
        attachmentId: ref.attachmentId, mediaType: ref.mediaType, bytes: ref.bytes,
        width: ref.width, height: ref.height, ...(ref.name === undefined ? {} : { name: ref.name }),
      }
      const transcript = await readTranscriptWindows(args.captureId)
      const window = transcript.find(w => mark.tMs >= w.startMs && mark.tMs < w.endMs)
        ?? transcript[transcript.length - 1]
      return {
        captureId: manifest.captureId,
        mark: { ...markSummary(mark), ...(window === undefined ? {} : { window: { startMs: window.startMs, endMs: window.endMs, text: window.text } }) },
        image,
      }
    },
  }
}

/** Register both tools on `ctx.tools`; returns a disposer. */
export function registerTools(scope: Context): () => void {
  const tools = scope.get('tools') as ToolsLike | undefined
  if (tools === undefined) return () => undefined
  const disposeInspect = tools.register(inspectToolDefinition())
  const disposeZoom = tools.register(zoomToolDefinition(scope))
  return () => { disposeZoom(); disposeInspect() }
}

export { errorMessage }
