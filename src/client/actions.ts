/** Actions bound to the Client context by the plugin entry. */
import type { MarkInput } from '../shared/types'
import type { FinishedCapture } from './state'

export interface RedlineActions {
  start: (sessionId: string | undefined) => void
  stop: () => void
  cancel: () => void
  /** Persist one drawn mark on the Host (which captures its keyframe). */
  addMark: (mark: MarkInput) => void
  /** Undo the last mark of the open capture. */
  undo: () => void
  /** Bound session or document changed while recording: stop capture and ask the user. */
  contextInterrupted: (reason: string) => void
  /** Keep the interrupted recording and continue finalizing. */
  saveInterrupted: () => void
  /** Discard the interrupted recording and delete its pack. */
  discardInterrupted: () => void
  /** Retry finalizing the last failed capture. */
  retry: () => void
  /** Discard the last failed capture and delete its pack. */
  discard: () => void
  /** Insert the ready capture's plain-text brief into the session's draft via `insertQuote`. */
  injectQuote: (capture: FinishedCapture, sessionId: string | undefined) => boolean
  /** Hide the briefing preview card. */
  closePreview: () => void
  /** Dismiss a permission guidance card. */
  dismissNotice: () => void
  /** Ask macOS to prompt for screen-recording permission from the guidance card. */
  requestPermission: () => void
}
