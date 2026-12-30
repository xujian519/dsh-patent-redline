import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  RedlineHostError, beginCapture, cancelCapture, checkScreenPermission, fetchSettings, finishCapture, markCapture,
  markCaptureInjected, requestScreenPermission, retryCapture, subscribeProgress, undoMark, uploadChunk,
} from '../src/client/host-api'
import { GUARD_HEADER, ROUTE_PREFIX } from '../src/shared/http'
import type { MarkRecord } from '../src/shared/types'

const fetchMock = vi.fn<typeof fetch>()

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function installFetch(): void {
  vi.stubGlobal('fetch', fetchMock)
}

function lastCall(): { url: string; init: RequestInit | undefined } {
  const call = fetchMock.mock.calls.at(-1)
  if (call === undefined) throw new Error('fetch was not called')
  return { url: String(call[0]), init: call[1] }
}

describe('host API wrappers', () => {
  it('posts begin requests with the guard header and JSON body', async () => {
    installFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, captureId: 'cap_x', dir: '/d', startedAtWallMs: 1, startedAtMonoMs: 2 }))
    const result = await beginCapture({ sessionId: 's1', documentId: 'doc', documentRevision: 'rev' })
    expect(result.captureId).toBe('cap_x')
    const { url, init } = lastCall()
    expect(url).toBe(`${ROUTE_PREFIX}/capture/begin`)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ [GUARD_HEADER]: '1', 'content-type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ sessionId: 's1', documentId: 'doc', documentRevision: 'rev' })
  })

  it('covers chunk, mark, undo, finish, retry, injected and cancel wrappers', async () => {
    installFetch()
    const mark: MarkRecord = { id: 'm_01_ab12', no: 1, type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } }

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, bytes: 3 }))
    await expect(uploadChunk('cap_x', 2, 'QUJD')).resolves.toBeUndefined()
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/chunk`)
    expect(JSON.parse(String(lastCall().init?.body))).toEqual({ captureId: 'cap_x', index: 2, audioBase64: 'QUJD' })

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, mark }))
    await expect(markCapture('cap_x', { type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } })).resolves.toEqual(mark)
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/mark`)

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, removed: 'm_01_ab12' }))
    await expect(undoMark('cap_x')).resolves.toBe('m_01_ab12')
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/undo`)

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, brief: 'ready', captureId: 'cap_x', dir: '/d', durationMs: 1, marks: [], transcript: [], provider: { id: 'p', name: 'P' }, summary: 's', audioBytes: 0 }))
    await expect(finishCapture('cap_x', 2)).resolves.toMatchObject({ brief: 'ready', captureId: 'cap_x' })
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/finish`)
    expect(JSON.parse(String(lastCall().init?.body))).toEqual({ captureId: 'cap_x', chunkCount: 2 })

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, brief: 'retry', captureId: 'cap_x' }))
    await expect(retryCapture('cap_x')).resolves.toMatchObject({ brief: 'retry' })
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/retry`)

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }))
    await expect(markCaptureInjected('cap_x')).resolves.toBeUndefined()
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/injected`)

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }))
    await expect(cancelCapture('cap_x')).resolves.toBeUndefined()
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/capture/cancel`)
  })

  it('turns non-JSON and refused answers into RedlineHostError messages', async () => {
    installFetch()
    fetchMock.mockResolvedValueOnce(new Response('not json', { status: 500 }))
    await expect(beginCapture({})).rejects.toMatchObject({
      name: 'RedlineHostError',
      message: 'host answered 500 without JSON',
    })
    expect(new RedlineHostError('x')).toBeInstanceOf(Error)

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false, error: 'capture refused' }, 400))
    await expect(beginCapture({})).rejects.toThrow('capture refused')

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false }, 409))
    await expect(beginCapture({})).rejects.toThrow('host refused with status 409')
  })

  it('preflights screen permission and reports malformed or refused answers', async () => {
    installFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, granted: true }))
    await expect(checkScreenPermission()).resolves.toEqual({ ok: true, granted: true })
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/permission`)
    expect(lastCall().init?.headers).toEqual({ [GUARD_HEADER]: '1' })

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false, error: 'denied here' }))
    await expect(checkScreenPermission()).rejects.toThrow('denied here')

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false, error: null }))
    await expect(checkScreenPermission()).rejects.toThrow('permission check failed')

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false }))
    await expect(checkScreenPermission()).rejects.toThrow('permission check failed')

    fetchMock.mockResolvedValueOnce(new Response('oops', { status: 502 }))
    await expect(checkScreenPermission()).rejects.toThrow('host answered 502 without JSON')
  })

  it('requests screen permission through the guarded POST route', async () => {
    installFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, granted: false, reason: '屏幕录制权限未授权' }))
    await expect(requestScreenPermission()).resolves.toEqual({ ok: true, granted: false, reason: '屏幕录制权限未授权' })
    const { url, init } = lastCall()
    expect(url).toBe(`${ROUTE_PREFIX}/permission/request`)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ [GUARD_HEADER]: '1', 'content-type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({})

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false, error: 'request failed' }))
    await expect(requestScreenPermission()).rejects.toThrow('request failed')
  })

  it('fetches settings and reports refused answers', async () => {
    installFetch()
    const settings = { ok: true, provider: null, tools: ['redline_inspect', 'redline_zoom'] }
    fetchMock.mockResolvedValueOnce(jsonResponse(settings))
    await expect(fetchSettings()).resolves.toEqual(settings)
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/settings`)

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false, error: 'settings down' }))
    await expect(fetchSettings()).rejects.toThrow('settings down')

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false, error: null }))
    await expect(fetchSettings()).rejects.toThrow('settings failed')

    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false }))
    await expect(fetchSettings()).rejects.toThrow('settings failed')
  })
})

describe('progress subscription', () => {
  it('parses split SSE frames, ignores malformed frames and aborts the controller on dispose', async () => {
    installFetch()
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: ready\ndata: {}\n\nevent: progress\ndata: {"captureId":"cap_x","step":"trans'))
        controller.enqueue(encoder.encode('cribe","done":1,"total":2}\n\nevent: progress\ndata: {bad\n\n'))
        controller.enqueue(encoder.encode('event: progress\n\nevent: other\ndata: {}\n\n'))
        controller.close()
      },
    })
    let signal: AbortSignal | undefined
    fetchMock.mockImplementationOnce(async (_url, init) => {
      signal = init?.signal ?? undefined
      return new Response(stream, { status: 200 })
    })
    const events: unknown[] = []
    const dispose = subscribeProgress((event) => { events.push(event) })
    expect(lastCall().url).toBe(`${ROUTE_PREFIX}/events`)
    dispose()
    expect(signal?.aborted).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(events).toEqual([{ captureId: 'cap_x', step: 'transcribe', done: 1, total: 2 }])
  })

  it('returns quietly for null bodies and unreachable hosts', async () => {
    installFetch()
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    const events: unknown[] = []
    const dispose = subscribeProgress((event) => { events.push(event) })
    await new Promise(resolve => setTimeout(resolve, 0))
    dispose()
    expect(events).toEqual([])

    fetchMock.mockRejectedValueOnce(new Error('network down'))
    const disposeSecond = subscribeProgress((event) => { events.push(event) })
    await new Promise(resolve => setTimeout(resolve, 0))
    disposeSecond()
    expect(events).toEqual([])
  })
})
