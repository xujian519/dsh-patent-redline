/**
 * Call the plugin's own Host routes from the page.
 *
 * The routes sit outside the shell's authenticated `/api` channel, so every
 * request carries the guard header; same-origin cookies still travel.
 * @module dsh-redline/client/host-api
 */
import { GUARD_HEADER, ROUTE_PREFIX } from '../shared/http'
import type {
  BeginCaptureResult, FinishCaptureResult, MarkInput, MarkRecord, ProgressEvent, ScreenPermissionResult, SettingsResult,
} from '../shared/types'

/** Error carrying the Host's message. */
export class RedlineHostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RedlineHostError'
  }
}

/** POST a JSON body and decode the Host answer. */
async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${ROUTE_PREFIX}${path}`, {
    method: 'POST',
    headers: { [GUARD_HEADER]: '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  let answer: { ok?: boolean; error?: string } & T
  try {
    answer = await response.json() as { ok?: boolean; error?: string } & T
  } catch {
    throw new RedlineHostError(`host answered ${String(response.status)} without JSON`)
  }
  if (answer.ok !== true) throw new RedlineHostError(answer.error ?? `host refused with status ${String(response.status)}`)
  return answer
}

/** Start one capture on the Host. */
export function beginCapture(input: {
  sessionId?: string
  documentId?: string
  documentRevision?: string
}): Promise<BeginCaptureResult> {
  return post('/capture/begin', input)
}

/** Upload one base64 WAV chunk. */
export async function uploadChunk(captureId: string, index: number, audioBase64: string): Promise<void> {
  await post('/capture/chunk', { captureId, index, audioBase64 })
}

/** Upload one mark; the Host numbers it and captures its keyframe. */
export async function markCapture(captureId: string, mark: MarkInput): Promise<MarkRecord> {
  const answer = await post<{ mark: MarkRecord }>('/capture/mark', { captureId, mark })
  return answer.mark
}

/** Undo the last mark of an open capture. */
export async function undoMark(captureId: string): Promise<string | null> {
  const answer = await post<{ removed: string | null }>('/capture/undo', { captureId })
  return answer.removed
}

/** Finish one capture after its chunks landed; resolves to the ready pack and briefing. */
export function finishCapture(captureId: string, chunkCount: number): Promise<FinishCaptureResult> {
  return post('/capture/finish', { captureId, chunkCount })
}

/** Retry finalizing a failed capture whose audio and marks were kept. */
export function retryCapture(captureId: string): Promise<FinishCaptureResult> {
  return post('/capture/retry', { captureId })
}

/** Tell the Host a ready capture was inserted into the session draft. */
export async function markCaptureInjected(captureId: string): Promise<void> {
  await post('/capture/injected', { captureId })
}

/** Remove a cancelled capture directory on the Host. */
export async function cancelCapture(captureId: string): Promise<void> {
  await post('/capture/cancel', { captureId })
}

/** Preflight the screen-recording permission before starting a capture. */
export async function checkScreenPermission(): Promise<ScreenPermissionResult> {
  const response = await fetch(`${ROUTE_PREFIX}/permission`, { headers: { [GUARD_HEADER]: '1' } })
  let answer: ScreenPermissionResult | { ok: false; error?: string }
  try {
    answer = await response.json() as ScreenPermissionResult | { ok: false; error?: string }
  } catch {
    throw new RedlineHostError(`host answered ${String(response.status)} without JSON`)
  }
  if (answer.ok !== true) throw new RedlineHostError('error' in answer ? (answer.error ?? 'permission check failed') : 'permission check failed')
  return answer
}

/** Ask macOS to prompt for screen-recording permission (needed after an ad-hoc rebuild). */
export function requestScreenPermission(): Promise<ScreenPermissionResult> {
  return post('/permission/request', {})
}

/** Read the current speech provider and Agent tool facts for the settings section. */
export async function fetchSettings(): Promise<SettingsResult> {
  const response = await fetch(`${ROUTE_PREFIX}/settings`, { headers: { [GUARD_HEADER]: '1' } })
  const answer = await response.json() as SettingsResult | { ok: false; error?: string }
  if (answer.ok !== true) throw new RedlineHostError('error' in answer ? (answer.error ?? 'settings failed') : 'settings failed')
  return answer
}

/**
 * Listen for Host-pushed finalizing progress.
 * `EventSource` cannot set the guard header, so the stream is read with fetch.
 * @returns a disposer that aborts the stream.
 */
export function subscribeProgress(onEvent: (event: ProgressEvent) => void): () => void {
  const controller = new AbortController()
  const run = async (): Promise<void> => {
    const response = await fetch(`${ROUTE_PREFIX}/events`, {
      headers: { [GUARD_HEADER]: '1' },
      signal: controller.signal,
    })
    if (response.body === null) return
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let split = buffer.indexOf('\n\n')
      while (split >= 0) {
        const block = buffer.slice(0, split)
        buffer = buffer.slice(split + 2)
        const data = block.split('\n').find(line => line.startsWith('data: '))
        if (block.startsWith('event: progress') && data !== undefined) {
          try { onEvent(JSON.parse(data.slice(6)) as ProgressEvent) } catch { /* ignore malformed frame */ }
        }
        split = buffer.indexOf('\n\n')
      }
    }
  }
  run().catch(() => { /* aborted or host unreachable; the page keeps working without progress */ })
  return () => { controller.abort() }
}
