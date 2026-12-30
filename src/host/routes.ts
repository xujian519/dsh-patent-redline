/**
 * HTTP routes of Redline.
 *
 * They live outside the shell's `/api` channel, so every request must carry the
 * plugin guard header (a cross-origin form or image cannot set it without a
 * preflight this plugin never answers) and a browser Origin must match the Host.
 * @module dsh-redline/host/routes
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { GUARD_HEADER, MAX_BODY_BYTES, MAX_CHUNK_BYTES, ROUTE_PREFIX } from '../shared/http.ts'
import type { ProgressEvent, ScreenPermissionResult, SettingsResult } from '../shared/types.ts'
import { beginCapture, cancelCapture, isCaptureId, redlineRoot, storeChunk } from './store.ts'
import { addMark, finalizeCapture, markInjected, retryFinalize, undoLastMark, validateMarkInput } from './finalize.ts'
import { checkScreenPermission, requestScreenPermission } from './helper.ts'
import type { SpeechServiceLike } from './transcribe.ts'

export { GUARD_HEADER, ROUTE_PREFIX }

/** What the routes need from the plugin. */
export interface RouteDeps {
  /** The DSH speech service, read at call time (absent in compositions without it). */
  readonly speech?: () => SpeechServiceLike | undefined
  /** Screen-recording permission preflight; defaults to the native helper. */
  readonly screenPermission?: () => Promise<ScreenPermissionResult>
  /** Screen-recording permission request (prompts macOS); defaults to the native helper. */
  readonly screenPermissionRequest?: () => Promise<ScreenPermissionResult>
}

/** Write a JSON answer. */
function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

/** Whether the request passes the guard header and same-origin check. */
function allowed(req: IncomingMessage): boolean {
  if (req.headers[GUARD_HEADER] !== '1') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

/** Read and parse a JSON body up to the byte limit. */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = []
  let total = 0
  for await (const part of req) {
    const bytes = Buffer.isBuffer(part) ? part : Buffer.from(part as Uint8Array)
    total += bytes.length
    if (total > MAX_BODY_BYTES) throw new Error('request body too large')
    parts.push(bytes)
  }
  const parsed: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('request body must be a JSON object')
  }
  return parsed as Record<string, unknown>
}

/** Decode canonical base64 and enforce the per-chunk limit. */
function decodeChunk(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length === 0) throw new Error('audioBase64 must be a non-empty string')
  const bytes = Buffer.from(value, 'base64')
  if (bytes.toString('base64') !== value) throw new Error('audioBase64 must be canonical base64')
  if (bytes.length > MAX_CHUNK_BYTES) throw new Error('audio chunk exceeds the 2 MiB limit')
  return bytes
}

/** Message from a caught failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One Server-Sent-Events stream of Host-pushed finalizing progress. */
function openEventStream(
  req: IncomingMessage,
  res: ServerResponse,
  subscribeProgress: (listener: (event: ProgressEvent) => void) => () => void,
): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  res.write('event: ready\ndata: {}\n\n')
  const unsubscribe = subscribeProgress((event) => {
    res.write(`event: progress\ndata: ${JSON.stringify(event)}\n\n`)
  })
  const heartbeat = setInterval(() => { res.write(': ping\n\n') }, 20_000)
  req.on('close', () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
}

/** Create the prefix handler for `/dsh-redline`. */
export function createHandlers(deps: RouteDeps) {
  const screenPermission = deps.screenPermission ?? checkScreenPermission
  const screenPermissionRequest = deps.screenPermissionRequest ?? requestScreenPermission
  const progressListeners = new Set<(event: ProgressEvent) => void>()
  const subscribeProgress = (listener: (event: ProgressEvent) => void): (() => void) => {
    progressListeners.add(listener)
    return () => { progressListeners.delete(listener) }
  }
  const publishProgress = (event: ProgressEvent): void => {
    for (const listener of progressListeners) listener(event)
  }
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!allowed(req)) {
      json(res, 403, { ok: false, error: 'missing guard header or cross-origin request' })
      return
    }
    const path = (req.url ?? '/').split('?')[0]!
    try {
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/health`) {
        json(res, 200, { ok: true, version: 1, root: redlineRoot() })
        return
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/events`) {
        openEventStream(req, res, subscribeProgress)
        return
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/permission`) {
        const result = await screenPermission()
        json(res, 200, result)
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/permission/request`) {
        await readJson(req)
        const result = await screenPermissionRequest()
        json(res, 200, result)
        return
      }
      if (req.method === 'GET' && path === `${ROUTE_PREFIX}/settings`) {
        const speech = deps.speech?.()
        let provider: SettingsResult['provider'] = null
        if (speech !== undefined) {
          try {
            const id = String(speech.snapshot().selection.providerId)
            const info = speech.listProviders().find(p => p.id === id)
            provider = {
              id,
              name: info?.name ?? id,
              location: info?.location ?? 'unknown',
            }
          } catch { /* provider service unavailable: report null */ }
        }
        const answer: SettingsResult = {
          ok: true,
          provider,
          tools: ['redline_inspect', 'redline_zoom'],
        }
        json(res, 200, answer)
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/begin`) {
        const body = await readJson(req)
        const permission = await screenPermission()
        if (!permission.granted) {
          throw new Error(`屏幕录制权限未授权：${permission.reason ?? '请先在系统设置中授权'}。请在 macOS 系统设置 → 隐私与安全性 → 屏幕录制 中允许 DSH Patent 后重试`)
        }
        const outcome = await beginCapture({
          ...(typeof body['sessionId'] === 'string' ? { sessionId: body['sessionId'] } : {}),
          ...(typeof body['documentId'] === 'string' ? { documentId: body['documentId'] } : {}),
          ...(typeof body['documentRevision'] === 'string' ? { documentRevision: body['documentRevision'] } : {}),
        })
        json(res, 200, { ok: true, ...outcome })
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/chunk`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        const index = body['index']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        if (typeof index !== 'number' || !Number.isInteger(index)) throw new Error('invalid chunk index')
        const bytes = await storeChunk(captureId, index, decodeChunk(body['audioBase64']))
        json(res, 200, { ok: true, bytes })
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/mark`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        const mark = await addMark(captureId, validateMarkInput(body['mark']))
        json(res, 200, { ok: true, mark })
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/undo`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        const removed = await undoLastMark(captureId)
        json(res, 200, { ok: true, removed })
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/finish`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        const chunkCount = body['chunkCount']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        if (typeof chunkCount !== 'number') throw new Error('invalid chunkCount')
        const result = await finalizeCapture(
          captureId, chunkCount, deps.speech?.(),
          undefined,
          (step, done, total) => { publishProgress({ captureId, step: step as ProgressEvent['step'], done, total }) },
        )
        json(res, 200, result)
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/retry`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        const result = await retryFinalize(
          captureId, deps.speech?.(),
          undefined,
          (step, done, total) => { publishProgress({ captureId, step: step as ProgressEvent['step'], done, total }) },
        )
        json(res, 200, result)
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/injected`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        await markInjected(captureId)
        json(res, 200, { ok: true })
        return
      }
      if (req.method === 'POST' && path === `${ROUTE_PREFIX}/capture/cancel`) {
        const body = await readJson(req)
        const captureId = body['captureId']
        if (!isCaptureId(captureId)) throw new Error('invalid captureId')
        await cancelCapture(captureId)
        json(res, 200, { ok: true })
        return
      }
      json(res, 404, { ok: false, error: `no such route: ${req.method ?? '?'} ${path}` })
    } catch (error: unknown) {
      json(res, 400, { ok: false, error: messageOf(error) })
    }
  }
}
