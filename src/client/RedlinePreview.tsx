/**
 * Brief preview card registered in `conversation.input.dock` (full-width
 * entries above the composer card) for the session bound to the capture.
 */
import { useState, useSyncExternalStore } from 'react'
import { redlineStore } from './state'
import type { RedlineActions } from './actions'
import { CheckIcon, CloseIcon, CopyIcon } from './RedlineIcons'
import { REDLINE_CSS, buttonClass } from './theme'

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
  const brief = state.previewBrief
  if (brief === undefined || state.phase === 'finalizing' || state.sessionId !== sessionId) return null
  const copyBrief = (): void => {
    navigator.clipboard.writeText(brief).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1500)
    }, () => undefined)
  }
  return (
    <div data-redline-preview className="redline-preview">
      <style>{REDLINE_CSS}</style>
      <div className="redline-preview__head">
        <strong style={{ fontSize: 12 }}>{tr('preview.title', '简报预览 · 纯文本引用 · 不附图片附件')}</strong>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={copyBrief} className={buttonClass('ghost', 'sm')}>
          {copied ? <CheckIcon size={12} color="currentColor" /> : <CopyIcon size={12} color="currentColor" />}
          {copied ? tr('preview.copied', '已复制') : tr('preview.copy', '复制纯文本简报')}
        </button>
        <button
          type="button"
          onClick={actions.closePreview}
          title={tr('preview.closeTitle', '关闭预览')}
          className={buttonClass('ghost', 'sm')}
        >
          <CloseIcon size={12} color="currentColor" />
          {tr('preview.close', '关闭')}
        </button>
      </div>
      <pre>{brief}</pre>
    </div>
  )
}
