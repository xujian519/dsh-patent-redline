/**
 * Shared client state: one capture at a time per window.
 * Slot components (composer button, overlay) and the menu stream read this store.
 */
import type { FinishCaptureResult, MarkAnchor, MarkType, NormalizedBox, NormalizedPoint } from '../shared/types'

/** Capture phases shown by the UI (PLAN state machine, M1 subset + interrupted). */
export type CapturePhase = 'idle' | 'requesting' | 'recording' | 'finalizing' | 'interrupted'

/** One drawn mark as rendered on the overlay. */
export interface UIMark {
  readonly id: string
  readonly no: number
  readonly type: MarkType
  readonly tMs: number
  readonly bbox: NormalizedBox
  readonly points?: readonly NormalizedPoint[]
  readonly anchor?: MarkAnchor
  readonly frame?: string
  readonly frameError?: string
}

/** Facts of the most recently finished capture, kept for quote insertion/retry. */
export type FinishedCapture = Pick<
  FinishCaptureResult,
  'captureId' | 'dir' | 'durationMs' | 'marks' | 'transcript' | 'provider' | 'brief'
>

/** A pack that failed to finalize; audio and marks remain on the Host for retry. */
export interface FailedCapture {
  readonly captureId: string
  readonly sessionId?: string | undefined
  readonly message: string
  /** The client-side audio upload did not complete, so the Host has no audio.wav yet. */
  readonly uploadIncomplete?: boolean | undefined
}

/** Live progress pushed by the Host while finalizing. */
export interface CaptureProgress {
  readonly step: string
  readonly done: number
  readonly total: number
  /** Client wall clock when this step's first progress event arrived (ETA baseline). */
  readonly startedAtMs?: number | undefined
}

/** Task says "可理解错误与恢复入口" for mic / screen capture permission denials. */
export interface PermissionNotice {
  readonly kind: 'mic' | 'screen'
  readonly message: string
}

export interface RedlineState {
  readonly phase: CapturePhase
  readonly captureId?: string | undefined
  readonly dir?: string | undefined
  readonly startedAtMs?: number | undefined
  /** performance.now() at recording start (monotonic mark timeline). */
  readonly startedPerfMs?: number | undefined
  readonly sessionId?: string | undefined
  /** Session id seen on the last-rendered composer button (menu entry uses it). */
  readonly lastSessionId?: string | undefined
  readonly documentId?: string | undefined
  readonly documentRevision?: string | undefined
  readonly marks: readonly UIMark[]
  readonly statusLine?: string | undefined
  readonly previewBrief?: string | undefined
  readonly lastCapture?: FinishedCapture | undefined
  readonly lastFailed?: FailedCapture | undefined
  readonly interruptReason?: string | undefined
  readonly progress?: CaptureProgress | undefined
  readonly notice?: PermissionNotice | undefined
  readonly message?: string | undefined
}

type Listener = () => void

let state: RedlineState = { phase: 'idle', marks: [] }
const listeners = new Set<Listener>()

export const redlineStore = {
  getSnapshot: (): RedlineState => state,
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  set(next: RedlineState): void {
    state = next
    for (const listener of listeners) listener()
  },
  patch(patch: Partial<RedlineState>): void {
    redlineStore.set({ ...state, ...patch })
  },
}
