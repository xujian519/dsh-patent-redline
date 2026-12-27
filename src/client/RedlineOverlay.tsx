/**
 * `shell.overlay` slot: recording capsule, annotation surface over the right
 * sidebar document, tool palette, mark tray, confirm/interrupt dialogs,
 * failure retry card, briefing preview card and idle toasts.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MarkAnchor, MarkInput, MarkType, NormalizedBox, NormalizedPoint } from '../shared/types'
import { redlineStore, type UIMark } from './state'
import type { RedlineActions } from './actions'
import type { RedlineProps } from './props'
import { anchorAtPoint, findDocRegion, type DocRegion } from './doc-target'

/** Format milliseconds as m:ss. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const RED = '#dc2626'

const TOOLS: readonly { type: MarkType; zh: string; label: string }[] = [
  { type: 'pen', zh: '红笔', label: 'pen' },
  { type: 'arrow', zh: '箭头', label: 'arrow' },
  { type: 'region', zh: '圈选', label: 'region' },
  { type: 'highlight', zh: '高亮块', label: 'highlight' },
]

const TYPE_LABEL: Record<string, string> = { pen: '红笔', arrow: '箭头', region: '圈选', highlight: '高亮块' }

interface DraftShape {
  readonly type: MarkType
  readonly points: readonly NormalizedPoint[]
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}

function toPx(p: NormalizedPoint, w: number, h: number): [number, number] {
  return [p.x * w, p.y * h]
}

/** Bounding box of a set of normalized points. */
export function pointsBox(points: readonly NormalizedPoint[]): NormalizedBox {
  let x1 = 1; let y1 = 1; let x2 = 0; let y2 = 0
  for (const p of points) {
    x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y)
    x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y)
  }
  return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) }
}

/** Arrow head polygon points for a segment. */
function arrowHead(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy) || 1
  const hl = Math.max(8, Math.min(14, len * 0.32))
  const ux = dx / len
  const uy = dy / len
  const ax = x2 - ux * hl
  const ay = y2 - uy * hl
  const ox = -uy * hl * 0.42
  const oy = ux * hl * 0.42
  return `${x2},${y2} ${ax + ox},${ay + oy} ${ax - ox},${ay - oy}`
}

/** Number bubble position for a mark. */
function bubblePos(mark: Pick<UIMark, 'type' | 'bbox' | 'points'>, w: number, h: number): [number, number] {
  const first = mark.points?.[0]
  let x: number
  let y: number
  if (first !== undefined && mark.type === 'pen') {
    x = first.x * w + 10
    y = first.y * h - 12
  } else if (first !== undefined && mark.type === 'arrow') {
    x = first.x * w + 8
    y = first.y * h - 12
  } else {
    x = mark.bbox.x * w - 3
    y = mark.bbox.y * h - 5
  }
  return [Math.max(14, Math.min(w - 14, x)), Math.max(14, Math.min(h - 14, y))]
}

/** SVG shape and bubble of one mark (committed or draft). */
function MarkGlyph({ mark, w, h, draft }: { mark: UIMark | (Omit<UIMark, 'id' | 'no'> & { no?: number }); w: number; h: number; draft?: boolean }) {
  const pts = mark.points ?? []
  const no = mark.no
  const bubble = no === undefined ? null : bubblePos(mark, w, h)
  if (mark.type === 'pen') {
    if (pts.length < 2) return null
    const str = pts.map(p => toPx(p, w, h).join(',')).join(' ')
    return (
      <g opacity={draft ? 0.75 : 1}>
        <polyline points={str} fill="none" stroke={RED} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        {bubble !== null && <NumberBubble x={bubble[0]} y={bubble[1]} no={no!} />}
      </g>
    )
  }
  if (mark.type === 'arrow') {
    if (pts.length < 2) return null
    const [x1, y1] = toPx(pts[0]!, w, h)
    const [x2, y2] = toPx(pts[1]!, w, h)
    return (
      <g opacity={draft ? 0.75 : 1}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={RED} strokeWidth={2.8} strokeLinecap="round" />
        <polygon points={arrowHead(x1, y1, x2, y2)} fill={RED} />
        {bubble !== null && <NumberBubble x={bubble[0]} y={bubble[1]} no={no!} />}
      </g>
    )
  }
  const rect = {
    x: mark.bbox.x * w, y: mark.bbox.y * h,
    width: mark.bbox.w * w, height: mark.bbox.h * h,
  }
  return (
    <g opacity={draft ? 0.75 : 1}>
      {mark.type === 'region'
        ? <rect {...rect} rx={9} fill="rgba(220,38,38,.06)" stroke={RED} strokeWidth={2.2} />
        : <rect {...rect} rx={3} fill="rgba(250,204,21,.45)" />}
      {bubble !== null && <NumberBubble x={bubble[0]} y={bubble[1]} no={no!} />}
    </g>
  )
}

function NumberBubble({ x, y, no }: { x: number; y: number; no: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={11} fill={RED} stroke="#fff" strokeWidth={2} />
      <text x={x} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">{no}</text>
    </g>
  )
}

function buttonStyle(background: string, color: string) {
  return {
    height: 26, padding: '0 10px', borderRadius: 6,
    border: `1px solid ${background === 'transparent' ? '#d0d7de' : background}`,
    background, color, cursor: 'pointer', fontSize: 12,
  } as const
}

const cardStyle = {
  background: '#fff', border: '1px solid #d0d7de', borderRadius: 12,
  boxShadow: '0 8px 28px rgba(15,17,21,.18)', color: '#1f2328', fontSize: 13,
} as const

/** The overlay component. */
export function RedlineOverlay({ t, actions }: RedlineProps & { actions: RedlineActions }) {
  const state = useSyncExternalStore(redlineStore.subscribe, redlineStore.getSnapshot)
  const [now, setNow] = useState(() => Date.now())
  const [region, setRegion] = useState<DocRegion | null>(null)
  const [tool, setTool] = useState<MarkType>('pen')
  const [draft, setDraft] = useState<DraftShape | null>(null)
  const [cancelModal, setCancelModal] = useState(false)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const draftStartRef = useRef(0)
  const tr = (key: string, fallback: string): string => t?.(key) ?? fallback
  const withCount = (text: string, n: number): string => text.replace('{n}', String(n))
  const active = state.phase === 'recording' || state.phase === 'finalizing' || state.marks.length > 0

  useEffect(() => {
    if (state.phase !== 'recording' && state.phase !== 'finalizing') return undefined
    const timer = setInterval(() => { setNow(Date.now()) }, 250)
    return () => { clearInterval(timer) }
  }, [state.phase])

  useEffect(() => {
    if (!active) { setRegion(null); return undefined }
    const update = (): void => {
      const next = findDocRegion()
      setRegion(prev => {
        if (prev === null && next === null) return prev
        if (prev !== null && next !== null && prev.left === next.left && prev.top === next.top &&
          prev.width === next.width && prev.height === next.height && prev.documentId === next.documentId) return prev
        return next
      })
    }
    update()
    const timer = setInterval(update, 300)
    window.addEventListener('resize', update)
    return () => { clearInterval(timer); window.removeEventListener('resize', update) }
  }, [active])

  useEffect(() => {
    if (state.phase !== 'recording') setDraft(null)
    if (state.phase !== 'recording') setCancelModal(false)
  }, [state.phase])

  // Context lock: switching the bound session or document/revision interrupts the capture.
  const sessionId = state.sessionId
  const lastSessionId = state.lastSessionId
  const documentId = state.documentId
  const documentRevision = state.documentRevision
  const captureId = state.captureId
  useEffect(() => {
    if (state.phase !== 'recording' || captureId === undefined) return undefined
    const timer = setInterval(() => {
      const cur = redlineStore.getSnapshot()
      if (cur.phase !== 'recording' || cur.captureId !== captureId) return
      if (cur.lastSessionId !== undefined && cur.sessionId !== undefined && cur.lastSessionId !== cur.sessionId) {
        actions.contextInterrupted('会话已切换')
        return
      }
      const next = findDocRegion()
      if (next === null) {
        actions.contextInterrupted('审阅稿已关闭或切换标签')
        return
      }
      if (cur.documentId !== undefined && next.documentId !== cur.documentId) {
        actions.contextInterrupted('文档已切换')
        return
      }
      if (cur.documentRevision !== undefined && next.documentRevision !== cur.documentRevision) {
        actions.contextInterrupted('文档版本已变化')
      }
    }, 500)
    return () => { clearInterval(timer) }
  }, [state.phase, captureId, sessionId, lastSessionId, documentId, documentRevision, actions])

  // Esc opens the cancel confirmation; inside the dialog Esc cancels and Enter keeps recording.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (redlineStore.getSnapshot().phase !== 'recording') return
      if (!cancelModal) {
        if (event.key === 'Escape') {
          event.preventDefault()
          setCancelModal(true)
        }
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setCancelModal(false)
        actions.cancel()
      } else if (event.key === 'Enter') {
        event.preventDefault()
        setCancelModal(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true) }
  }, [cancelModal, actions])

  const localPoint = useCallback((event: React.PointerEvent): NormalizedPoint | null => {
    if (region === null) return null
    return {
      x: clamp01((event.clientX - region.left) / region.width),
      y: clamp01((event.clientY - region.top) / region.height),
    }
  }, [region])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (state.phase !== 'recording' || region === null || cancelModal) return
    const p = localPoint(event)
    if (p === null) return
    event.currentTarget.setPointerCapture(event.pointerId)
    draftStartRef.current = Math.max(0, Math.round(performance.now() - (state.startedPerfMs ?? performance.now())))
    setDraft({ type: tool, points: tool === 'pen' ? [p] : [p, p] })
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (draft === null) return
    const p = localPoint(event)
    if (p === null) return
    if (draft.type === 'pen') {
      const last = draft.points[draft.points.length - 1]!
      if (Math.hypot(p.x - last.x, p.y - last.y) < 0.002) return
      setDraft({ type: 'pen', points: [...draft.points, p] })
    } else {
      setDraft({ type: draft.type, points: [draft.points[0]!, p] })
    }
  }

  const finishDraft = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (draft === null || region === null) return
    const p = localPoint(event)
    const end = p ?? draft.points[draft.points.length - 1]!
    const points = draft.type === 'pen' ? draft.points : [draft.points[0]!, end]
    setDraft(null)
    const bbox = pointsBox(draft.type === 'pen' ? points : [points[0]!, points[points.length - 1]!])
    if (draft.type === 'pen' && draft.points.length < 3) return
    if (draft.type === 'arrow' && Math.hypot(points[1]!.x - points[0]!.x, points[1]!.y - points[0]!.y) < 0.01) return
    if ((draft.type === 'region' || draft.type === 'highlight') && (bbox.w < 0.01 || bbox.h < 0.01)) return
    const cx = region.left + (bbox.x + bbox.w / 2) * region.width
    const cy = region.top + (bbox.y + bbox.h / 2) * region.height
    const anchor: MarkAnchor = {
      ...anchorAtPoint(cx, cy, region, surfaceRef.current),
      ...(state.documentRevision === undefined ? {} : { documentRevision: state.documentRevision }),
    }
    const tMs = draftStartRef.current
    const endMs = Math.max(tMs, Math.round(performance.now() - (state.startedPerfMs ?? performance.now())))
    const rootEl = region.root as HTMLElement
    const mark: MarkInput = {
      type: draft.type, tMs, endMs, bbox,
      ...(draft.type === 'pen' || draft.type === 'arrow' ? { points } : {}),
      ...(Object.keys(anchor).length > 0 ? { anchor } : {}),
      viewport: {
        width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio,
        scrollX: rootEl.scrollLeft ?? 0, scrollY: rootEl.scrollTop ?? 0,
        contentWidth: region.width, contentHeight: region.height,
      },
    }
    actions.addMark(mark)
  }

  const elapsed = state.startedAtMs === undefined ? 0 : now - state.startedAtMs
  const progressText = (() => {
    const progress = state.progress
    if (progress === undefined) return undefined
    if (progress.step !== 'transcribe') return tr('progress.brief', '生成简报')
    const base = `${tr('progress.transcribe', '分段转写')} ${String(progress.done)}/${String(progress.total)} ${tr('progress.unit', '段')}`
    if (progress.done <= 0 || progress.done >= progress.total || progress.startedAtMs === undefined) return base
    const elapsedMs = Math.max(0, now - progress.startedAtMs)
    const remainingSeconds = Math.max(1, Math.ceil(elapsedMs * (progress.total - progress.done) / progress.done / 1000))
    return `${base} · ${tr('progress.remaining', '预计剩余约 {s} 秒').replace('{s}', String(remainingSeconds))}`
  })()
  const showSurface = region !== null && (state.phase === 'recording' || state.marks.length > 0)
  const W = region?.width ?? 0
  const H = region?.height ?? 0

  return (
    <>
      {state.phase === 'idle' && state.message !== undefined && state.lastFailed === undefined && (
        <div style={{
          position: 'fixed', left: '50%', bottom: 110, transform: 'translateX(-50%)', zIndex: 62,
          display: 'flex', alignItems: 'center', gap: 10, background: '#1f2328', color: '#fff',
          fontSize: 12, padding: '6px 12px', borderRadius: 8, maxWidth: '70vw',
        }}>
          <span>{state.message}</span>
          {state.lastCapture !== undefined && (
            <button
              type="button"
              onClick={() => { actions.injectQuote(state.lastCapture!, state.sessionId) }}
              style={{ height: 22, padding: '0 8px', borderRadius: 5, border: 'none', background: '#4176e6', color: '#fff', cursor: 'pointer', fontSize: 11 }}
            >
              {t?.('inject') ?? '注入引用'}
            </button>
          )}
        </div>
      )}

      {state.phase === 'idle' && state.lastFailed !== undefined && (
        <div style={{ ...cardStyle, position: 'fixed', left: '50%', bottom: 140, transform: 'translateX(-50%)', zIndex: 63, maxWidth: 560, padding: '10px 14px' }}>
          <div style={{ marginBottom: 8, lineHeight: 1.5 }}>{state.lastFailed.message}</div>
          <div style={{ fontSize: 11, color: '#57606a', marginBottom: 10 }}>
            {tr('failed.note', '标记与音频保留在临时目录，重试不会丢失；丢弃将删除该捕获包。')}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={actions.discard} style={buttonStyle('transparent', '#57606a')}>{tr('common.discard', '丢弃')}</button>
            <button type="button" onClick={actions.retry} style={buttonStyle('#4176e6', '#fff')}>{tr('common.retry', '重试')}</button>
          </div>
        </div>
      )}

      {showSurface && region !== null && (
        <>
          <div
            ref={surfaceRef}
            data-redline-surface
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishDraft}
            onPointerCancel={() => { setDraft(null) }}
            style={{
              position: 'fixed', left: region.left, top: region.top, width: W, height: H, zIndex: 55,
              pointerEvents: state.phase === 'recording' && !cancelModal ? 'auto' : 'none',
              cursor: state.phase === 'recording' ? 'crosshair' : 'default', touchAction: 'none',
            }}
          >
            <svg width={W} height={H} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
              {state.marks.map(mark => <MarkGlyph key={mark.id} mark={mark} w={W} h={H} />)}
              {draft !== null && (
                <MarkGlyph
                  mark={{ type: draft.type, tMs: 0, bbox: pointsBox(draft.points), points: draft.points }}
                  w={W} h={H} draft
                />
              )}
            </svg>
          </div>

          {state.phase === 'recording' && (
            <div data-redline-toolbar style={{
              position: 'fixed', left: region.left + 12, top: region.top + 8, zIndex: 58,
              display: 'flex', alignItems: 'center', gap: 4, padding: '4px 6px', borderRadius: 10,
              background: 'rgba(255,255,255,.96)', border: '1px solid #d0d7de', boxShadow: '0 4px 16px rgba(15,17,21,.12)',
            }}>
              {TOOLS.map(item => {
                const activeTool = tool === item.type
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => { setTool(item.type) }}
                    title={tr(`tool.${item.label}`, item.zh)}
                    style={{
                      height: 26, padding: '0 8px', borderRadius: 6, cursor: 'pointer', fontSize: 12,
                      border: '1px solid ' + (activeTool ? RED : 'transparent'),
                      background: activeTool ? 'rgba(220,38,38,.08)' : 'transparent',
                      color: activeTool ? RED : '#1f2328', fontWeight: activeTool ? 600 : 400,
                    }}
                  >
                    {tr(`tool.${item.label}`, item.zh)}
                  </button>
                )
              })}
              <span style={{ width: 1, height: 16, background: '#e5e7eb', margin: '0 2px' }} />
              <button
                type="button"
                onClick={actions.undo}
                disabled={state.marks.length === 0}
                title={tr('tool.undoTitle', '撤销上一个标记')}
                style={{
                  height: 26, padding: '0 8px', borderRadius: 6, border: 'none', background: 'transparent',
                  color: state.marks.length === 0 ? '#9ca3af' : '#1f2328', cursor: state.marks.length === 0 ? 'default' : 'pointer', fontSize: 12,
                }}
              >
                {tr('tool.undo', '撤销')}
              </button>
            </div>
          )}

          {state.marks.length > 0 && (
            <div data-redline-tray style={{
              position: 'fixed', left: region.left + 12, bottom: Math.max(12, window.innerHeight - region.top - region.height + 12),
              zIndex: 58, maxWidth: Math.max(240, region.width - 24), display: 'flex', flexDirection: 'column', gap: 4,
              padding: '6px 8px', borderRadius: 10, background: 'rgba(255,255,255,.96)', border: '1px solid #d0d7de',
              boxShadow: '0 4px 16px rgba(15,17,21,.12)', fontSize: 11, color: '#1f2328',
            }}>
              <div style={{ color: '#57606a' }}>{withCount(tr('tray.header', '标记 {n} 处'), state.marks.length)}</div>
              {state.marks.map(mark => (
                <div key={mark.id} style={{ display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>
                  <span style={{ width: 16, height: 16, borderRadius: 8, background: RED, color: '#fff', fontSize: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{mark.no}</span>
                  <span>{tr(`tool.${mark.type}`, TYPE_LABEL[mark.type] ?? mark.type)}</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums', color: '#57606a' }}>{clock(mark.tMs)}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220, color: '#57606a' }}>
                    {mark.anchor?.text ?? tr('tray.noAnchor', '（无文本锚点）')}
                  </span>
                  {mark.frameError !== undefined && <span style={{ color: '#b45309' }}>{tr('tray.missingFrame', '缺帧')}</span>}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {state.phase === 'requesting' && (
        <div style={capsuleStyle}>
          <strong>{tr('requesting', '正在请求麦克风权限…')}</strong>
          <button type="button" onClick={actions.cancel} style={buttonStyle('transparent', '#57606a')}>{t?.('cancel') ?? '取消'}</button>
        </div>
      )}

      {state.phase === 'recording' && (
        <div style={capsuleStyle}>
          <span style={{ width: 8, height: 8, borderRadius: 4, background: RED }} />
          <strong>{tr('recording', '录音中')}</strong>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{clock(elapsed)}</span>
          <span style={{ color: '#57606a' }}>{withCount(tr('tray.header', '标记 {n} 处'), state.marks.length)}</span>
          <span style={{ color: '#9ca3af' }}>{state.captureId ?? ''}</span>
          <button type="button" onClick={actions.stop} style={buttonStyle('#4176e6', '#fff')}>
            {tr('stop', '停止并生成')}
          </button>
          <button type="button" onClick={() => { setCancelModal(true) }} style={buttonStyle('transparent', '#57606a')}>
            {tr('cancel', '取消')}
          </button>
        </div>
      )}

      {state.phase === 'finalizing' && (
        <div style={capsuleStyle}>
          <span style={{ width: 8, height: 8, borderRadius: 4, background: '#4176e6' }} />
          <strong>{progressText ?? state.statusLine ?? tr('finalizing', '正在生成…')}</strong>
          <span style={{ color: '#57606a' }}>{state.captureId ?? ''}</span>
        </div>
      )}

      {state.notice !== undefined && (
        <div data-redline-notice style={{
          ...cardStyle, position: 'fixed', left: '50%', bottom: 196, transform: 'translateX(-50%)', zIndex: 64,
          maxWidth: 560, padding: '10px 14px',
        }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>
            {state.notice.kind === 'mic' ? tr('notice.mic.title', '麦克风权限被拒') : tr('notice.screen.title', '屏幕录制权限被拒')}
          </div>
          <div style={{ fontSize: 12, color: '#57606a', lineHeight: 1.5, marginBottom: 8 }}>
            {state.notice.kind === 'mic'
              ? tr('notice.mic.body', '请在 macOS 系统设置 → 隐私与安全性 → 麦克风 中勾选 DSH Patent，然后重试。')
              : tr('notice.screen.body', '请在系统设置 → 隐私与安全性 → 屏幕录制 中勾选 DSH Patent 或 RedlineHelper，然后点「重试」；未授权前不会开始录制，也不会退化为无关键帧捕获。')}
          </div>
          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 10, wordBreak: 'break-word' }}>{state.notice.message}</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => { actions.dismissNotice(); actions.start(state.lastSessionId) }} style={buttonStyle('#4176e6', '#fff')}>
              {tr('notice.retry', '重试')}
            </button>
            <button type="button" onClick={actions.dismissNotice} style={buttonStyle('transparent', '#57606a')}>{tr('notice.dismiss', '知道了')}</button>
          </div>
        </div>
      )}

      {state.phase === 'recording' && cancelModal && (
        <div style={backdropStyle}>
          <div role="dialog" aria-modal="true" style={{ ...cardStyle, padding: '16px 18px', width: 360 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{tr('cancelModal.title', '取消本次红线捕获？')}</div>
            <div style={{ fontSize: 12, color: '#57606a', marginBottom: 14 }}>
              {withCount(tr('cancelModal.body', '已录制的音频与 {n} 处标记将被删除。按 Esc 丢弃并取消，按 Enter 继续录制。'), state.marks.length)}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => { setCancelModal(false) }} style={buttonStyle('#4176e6', '#fff')}>{tr('cancelModal.keep', '继续录制')}</button>
              <button type="button" onClick={() => { setCancelModal(false); actions.cancel() }} style={buttonStyle('transparent', '#57606a')}>{tr('cancelModal.discard', '丢弃并取消')}</button>
            </div>
          </div>
        </div>
      )}

      {state.phase === 'interrupted' && (
        <div style={backdropStyle}>
          <div role="dialog" aria-modal="true" style={{ ...cardStyle, padding: '16px 18px', width: 400 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{tr('interrupt.title', '红线捕获已中断')}</div>
            <div style={{ fontSize: 12, color: '#57606a', marginBottom: 14 }}>
              {withCount(tr('interrupt.body', '原因：{reason}。采集已停止；可以保存已录内容继续生成（仍会投递到原绑定会话），或丢弃并删除本次捕获包。'), 0).replace('{reason}', state.interruptReason ?? tr('interrupt.defaultReason', '上下文已变化'))}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={actions.discardInterrupted} style={buttonStyle('transparent', '#57606a')}>{tr('interrupt.discard', '丢弃并退出')}</button>
              <button type="button" onClick={actions.saveInterrupted} style={buttonStyle('#4176e6', '#fff')}>{tr('interrupt.save', '保存并继续生成')}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

const capsuleStyle = {
  position: 'fixed', left: '50%', bottom: 104, transform: 'translateX(-50%)', zIndex: 60,
  display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 12,
  background: '#ffffff', border: '1px solid #d0d7de', boxShadow: '0 6px 24px rgba(15,17,21,.14)',
  fontSize: 12, color: '#1f2328', whiteSpace: 'nowrap',
} as const

const backdropStyle = {
  position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(15,17,21,.32)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
} as const
