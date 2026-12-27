/** Wire payloads shared by the Host routes and the Client uploader. */
export interface BeginCaptureRequest {
  readonly sessionId?: string
  readonly documentId?: string
  readonly documentRevision?: string
  readonly clientStartedAtMs?: number
}
/** Answer to `POST /dsh-redline/capture/begin`. */
export interface BeginCaptureResult {
  readonly ok: true
  readonly captureId: string
  readonly dir: string
  /** Host wall clock at capture start (display only). */
  readonly startedAtWallMs: number
  /** Host monotonic clock (`performance.now()`) at capture start; shared timeline zero. */
  readonly startedAtMonoMs: number
}
/** Upload one 30 s PCM16 WAV chunk encoded as canonical base64. */
export interface UploadChunkRequest {
  readonly captureId: string
  readonly index: number
  readonly audioBase64: string
}
/** Answer to `POST /dsh-redline/capture/chunk`. */
export interface UploadChunkResult {
  readonly ok: true
  readonly bytes: number
}

/** Mark kinds the annotator can draw. */
export type MarkType = 'pen' | 'arrow' | 'region' | 'highlight'

/** One point in normalized content-area coordinates (`0..1`). */
export interface NormalizedPoint {
  readonly x: number
  readonly y: number
}

/** Axis-aligned normalized bounding box. */
export interface NormalizedBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** Anchor collected from the document under a mark (all optional; best-effort in M1). */
export interface MarkAnchor {
  readonly text?: string
  readonly selector?: string
  readonly paragraphId?: string
  readonly claimNumber?: number
  readonly documentRevision?: string
}

/** Viewport facts captured when the mark was drawn. */
export interface MarkViewport {
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly scrollX: number
  readonly scrollY: number
  readonly contentWidth: number
  readonly contentHeight: number
}

/** A mark as the Client submits it when the pointer is released. */
export interface MarkInput {
  readonly type: MarkType
  /** Milliseconds since capture start on the shared monotonic timeline (stroke start). */
  readonly tMs: number
  /** Stroke end on the same timeline (defaults to tMs when absent). */
  readonly endMs?: number
  readonly bbox: NormalizedBox
  /** Pen polyline (>= 2 points) or arrow endpoints (2 points). */
  readonly points?: readonly NormalizedPoint[]
  readonly anchor?: MarkAnchor
  readonly viewport?: MarkViewport
}

/** A mark as stored in `marks.json` after the Host numbered it and tried to capture a keyframe. */
export interface MarkRecord extends MarkInput {
  readonly id: string
  readonly no: number
  readonly frame?: string
  readonly frameError?: string
  /** Actual keyframe capture time on the shared monotonic timeline (host/helper clock). */
  readonly frameTMs?: number
  /** Helper capture latency in milliseconds. */
  readonly frameLatencyMs?: number
  /** Host arrival time of the mark request on the shared timeline (audit only). */
  readonly receivedAtMs?: number
}

/** Upload one mark. */
export interface AddMarkRequest {
  readonly captureId: string
  readonly mark: MarkInput
}

/** Answer to `POST /dsh-redline/capture/mark`. */
export interface AddMarkResult {
  readonly ok: true
  readonly mark: MarkRecord
}

/** Undo the last mark of a capture. */
export interface UndoMarkRequest {
  readonly captureId: string
}

/** Answer to `POST /dsh-redline/capture/undo`. */
export interface UndoMarkResult {
  readonly ok: true
  readonly removed: string | null
}

/** Finish a capture after every chunk landed. */
export interface FinishCaptureRequest {
  readonly captureId: string
  readonly chunkCount: number
}
/** One 15 s transcription window after 1 s overlap has been removed. */
export interface TranscriptWindow {
  readonly index: number
  readonly startMs: number
  readonly endMs: number
  readonly text: string
}

/** Answer to `POST /dsh-redline/capture/finish`: the whole ready pack and its briefing. */
export interface FinishCaptureResult {
  readonly ok: true
  readonly audioBytes: number
  readonly captureId: string
  readonly dir: string
  readonly durationMs: number
  readonly marks: readonly MarkRecord[]
  readonly transcript: readonly TranscriptWindow[]
  readonly provider: { readonly id: string; readonly name: string }
  readonly summary: string
  /** Ready-to-inject plain-text quote (also written to summary.md). */
  readonly brief: string
}

/** Error answer shared by every route. */
export interface RouteError {
  readonly ok: false
  readonly error: string
}
/** Finalizing progress pushed from the Host to connected Client pages over SSE. */
export interface ProgressEvent {
  readonly captureId: string
  readonly step: 'transcribe' | 'brief'
  readonly done: number
  readonly total: number
}

/** Screen-recording permission preflight answered by the Host helper. */
export interface ScreenPermissionResult {
  readonly ok: true
  readonly granted: boolean
  readonly reason?: string
}

/** Settings facts read by the Client settings section. */
export interface SettingsResult {
  readonly ok: true
  readonly provider: { readonly id: string; readonly name: string; readonly location: string } | null
  readonly tools: readonly string[]
}
