/**
 * Brief preview card registered in `conversation.input.dock` (full-width
 * entries above the composer card) for the session bound to the capture.
 */
import { useState, useSyncExternalStore } from 'react'
import { redlineStore } from './state'
import type { RedlineActions } from './actions'

function buttonStyle(background: string, color: string) {
  return {
    height: 26, padding: '0 10px', borderRadius: 6,
    border: `1px solid ${background === 'transparent' ? '#d0d7de' : background}`,
    background, color, cursor: 'pointer', fontSize: 12,
  } as const
}

/** Props supplied by the dock slot: session identity, shared actions and locale. */
export interface RedlinePreviewProps {
  readonly sessionId?: string | undefined
  readonly actions: RedlineActions
  readonly t?: ((key: string) => string) | undefined
}

/** Plain-text brief preview for the bound session, above the composer input card. */
export function RedlinePreview({ sessionId, actions, t }: RedlinePreviewProps) {
  const state = useSyncExternalStore(redlineStore.subscribe, redlineStore.getSnapshot)
  const [copied, setCopied] = useState(false)
  const tr = (key: string, fallback: string): string => t?.(key) ?? fallback
  if (state.previewBrief === undefined || state.phase === 'finalizing' || state.sessionId !== sessionId) return null
  const copyBrief = (): void => {
    const text = state.previewBrief
    if (text === undefined) return
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1500)
    }, () => undefined)
  }
  return (
    <div data-redline-preview style={{
      width: '100%', boxSizing: 'border-box', maxHeight: 280, marginBottom: 8,
      display: 'flex', flexDirection: 'column', overflow: 'hidden',
      background: '#fff', border: '1px solid #d0d7de', borderRadius: 12,
      color: '#1f2328', fontSize: 13,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid #eef0f3' }}>
        <strong style={{ fontSize: 12 }}>{tr('preview.title', '简报预览 · 纯文本引用 · 不附图片附件')}</strong>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={copyBrief} style={buttonStyle('transparent', '#1f2328')}>
          {copied ? tr('preview.copied', '已复制') : tr('preview.copy', '复制纯文本简报')}
        </button>
        <button type="button" onClick={actions.closePreview} title={tr('preview.closeTitle', '关闭预览')} style={buttonStyle('transparent', '#57606a')}>
          {tr('preview.close', '关闭')}
        </button>
      </div>
      <pre style={{
        margin: 0, padding: '8px 12px', fontSize: 11, lineHeight: 1.55, whiteSpace: 'pre-wrap',
        overflow: 'auto', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      }}>{state.previewBrief}</pre>
    </div>
  )
}
