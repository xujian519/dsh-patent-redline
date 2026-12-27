/** Composer-left button (`conversation.input.left`) that starts or stops a capture. */
import { useEffect, useSyncExternalStore } from 'react'
import { redlineStore } from './state'
import type { RedlineActions } from './actions'
import type { RedlineProps } from './props'
import { PenIcon } from './RedlineIcons'
import { REDLINE_CSS, REDLINE_TOKENS } from './theme'

/** The 红线 button. */
export function RedlineButton({ t, sessionId, actions }: RedlineProps & { actions: RedlineActions }) {
  const state = useSyncExternalStore(redlineStore.subscribe, redlineStore.getSnapshot)
  useEffect(() => {
    if (sessionId !== undefined && redlineStore.getSnapshot().lastSessionId !== sessionId) {
      redlineStore.patch({ lastSessionId: sessionId })
    }
  }, [sessionId])
  const recording = state.phase === 'recording'
  const label = recording ? (t?.('stop') ?? '停止') : (t?.('button') ?? '红线')
  return (
    <>
      <style>{REDLINE_CSS}</style>
      <button
        type="button"
        className="dsh-redline-button"
        data-recording={recording ? 'true' : 'false'}
        title={recording ? '停止红线捕获' : '红线标注：开始捕获'}
        onClick={() => {
          if (recording) actions.stop()
          else actions.start(sessionId)
        }}
      >
        <PenIcon size={15} color={recording ? REDLINE_TOKENS.color.red : 'currentColor'} filled={recording} />
        {label}
      </button>
    </>
  )
}
