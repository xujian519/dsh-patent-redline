/** Composer-left button (`conversation.input.left`) that starts or stops a capture. */
import { useEffect, useSyncExternalStore } from 'react'
import { redlineStore } from './state'
import type { RedlineActions } from './actions'
import type { RedlineProps } from './props'

/** The 红线 button. */
export function RedlineButton({ t, sessionId, actions }: RedlineProps & { actions: RedlineActions }) {
  const state = useSyncExternalStore(redlineStore.subscribe, redlineStore.getSnapshot)
  useEffect(() => {
    if (sessionId !== undefined && redlineStore.getSnapshot().lastSessionId !== sessionId) {
      redlineStore.patch({ lastSessionId: sessionId })
    }
  }, [sessionId])
  const recording = state.phase === 'recording'
  const label = recording ? `● ${t?.('stop') ?? '停止'}` : (t?.('button') ?? '红线')
  return (
    <button
      type="button"
      className="dsh-redline-button"
      title={recording ? '停止红线捕获' : '红线标注：开始捕获'}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, height: 28, padding: '0 8px',
        border: 'none', borderRadius: 8, background: 'transparent', cursor: 'pointer',
        color: recording ? '#dc2626' : 'inherit', fontSize: 12, fontWeight: 500,
      }}
      onClick={() => {
        if (recording) actions.stop()
        else actions.start(sessionId)
      }}
    >
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M11.8 1.9l2.3 2.3-7.6 7.6-3.2.9.9-3.2z" fill={recording ? '#dc2626' : 'none'}
          stroke={recording ? '#dc2626' : 'currentColor'} strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
      {label}
    </button>
  )
}
