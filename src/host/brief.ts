/**
 * Build the plain-text briefing that goes into the draft quote (`insertQuote`)
 * and the human-readable `summary.md` inside the capture pack.
 */
import type { MarkRecord, TranscriptWindow } from '../shared/types.ts'

/** Format milliseconds as m:ss. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const TYPE_LABEL: Record<string, string> = {
  pen: '红笔',
  arrow: '箭头',
  region: '圈选',
  highlight: '高亮块',
}

export interface BriefInput {
  readonly captureId: string
  readonly dir: string
  readonly durationMs: number
  readonly marks: readonly MarkRecord[]
  readonly transcript: readonly TranscriptWindow[]
  readonly provider: { readonly id: string; readonly name: string }
  readonly documentId?: string
  readonly documentRevision?: string
  readonly sessionId?: string
}

/** Anchor summary of one mark. */
function anchorLine(mark: MarkRecord): string {
  const a = mark.anchor
  const parts: string[] = []
  if (a?.claimNumber !== undefined) parts.push(`权利要求${String(a.claimNumber)}`)
  else if (a?.paragraphId !== undefined) parts.push(`段落 ${a.paragraphId}`)
  if (a?.text !== undefined && a.text.length > 0) parts.push(`「${a.text.slice(0, 60)}」`)
  return parts.length > 0 ? parts.join(' · ') : '（未取到文本锚点）'
}

/** Which 15 s window a mark falls into. */
export function windowOf(marks: readonly MarkRecord[], transcript: readonly TranscriptWindow[]): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const mark of marks) {
    const index = transcript.findIndex(w => mark.tMs >= w.startMs && mark.tMs < w.endMs)
    const target = index >= 0 ? index : transcript.length - 1
    if (target < 0) continue
    const list = out.get(target) ?? []
    list.push(mark.no)
    out.set(target, list)
  }
  return out
}

/** Build the briefing text injected through `insertQuote` and saved as `summary.md`. */
export function buildBrief(input: BriefInput): string {
  const lines: string[] = []
  lines.push(`红线捕获 ${clock(input.durationMs)} · ${input.marks.length} 处标记`)
  lines.push(`captureId：${input.captureId}`)
  lines.push(`捕获包：${input.dir}`)
  const docParts: string[] = []
  if (input.documentId !== undefined) docParts.push(`文档：${input.documentId}`)
  if (input.documentRevision !== undefined) docParts.push(`版本：${input.documentRevision}`)
  if (input.sessionId !== undefined) docParts.push(`会话：${input.sessionId}`)
  if (docParts.length > 0) lines.push(docParts.join(' · '))
  lines.push(`转写供应商：${input.provider.name}（${input.provider.id}，跟随 DSH 全局语音设置）`)
  lines.push('')
  lines.push('【标记清单】')
  if (input.marks.length === 0) lines.push('（无标记）')
  for (const mark of input.marks) {
    const frame = mark.frame !== undefined ? `关键帧 frames/${mark.frame}` : `关键帧缺失（${mark.frameError ?? '未抓取'}）`
    lines.push(`${mark.no}. ${TYPE_LABEL[mark.type] ?? mark.type} @ ${clock(mark.tMs)} · ${anchorLine(mark)} · ${frame}`)
  }
  lines.push('')
  lines.push('【口述转写】（15 s 窗口 + 1 s 重叠近似关联，无词级时间戳）')
  if (input.transcript.length === 0) lines.push('（无语音）')
  const assoc = windowOf(input.marks, input.transcript)
  for (const w of input.transcript) {
    const ids = assoc.get(w.index) ?? []
    const tag = ids.length > 0 ? ` · 关联标记 ${ids.map(n => `#${String(n)}`).join(' ')}` : ' · 未关联到标记'
    lines.push(`[${clock(w.startMs)}–${clock(w.endMs)}]${tag}`)
    lines.push(w.text.length > 0 ? w.text : '（此窗口未识别到文字）')
  }
  lines.push('')
  lines.push('以上为近似关联；关键帧不内联，请用 redline_inspect / redline_zoom 按需读取（M2 工具尚未接入时为目录内 frames/ 文件）。')
  return lines.join('\n')
}
