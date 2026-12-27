import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHandlers, GUARD_HEADER, ROUTE_PREFIX } from '../src/host/routes'
import { checkScreenPermission } from '../src/host/helper'
import { wavHeader } from '../src/host/wav'

let home: string
let server: Server
let base: string
let screenAllowed: boolean
const previous = process.env.DSH_HOME
const previousHelper = process.env.REDLINE_HELPER_PATH

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-routes-'))
  process.env.DSH_HOME = home
  process.env.REDLINE_HELPER_PATH = join(home, 'no-such-helper')
  screenAllowed = true
  const fakeSpeech = {
    resolve: (request: { audio: Uint8Array }) => ({ ...request, provider: {} }),
    transcribe: async () => ({ text: '所述滑套', audioSeconds: 0.2, inferenceSeconds: 0.05 }),
    listProviders: () => [{ id: 'sensevoice-local', name: 'SenseVoice 本地', location: 'host-local' }],
    snapshot: () => ({ selection: { providerId: 'sensevoice-local' } }),
  }
  const handler = createHandlers({
    speech: () => fakeSpeech,
    screenPermission: async () => screenAllowed
      ? { ok: true as const, granted: true }
      : { ok: true as const, granted: false, reason: '屏幕录制权限未授权' },
  })
  server = createServer((req: IncomingMessage, res: ServerResponse) => { void handler(req, res) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  base = `http://127.0.0.1:${address.port}`
})

afterEach(async () => {
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  if (previousHelper === undefined) delete process.env.REDLINE_HELPER_PATH
  else process.env.REDLINE_HELPER_PATH = previousHelper
  await rm(home, { recursive: true, force: true })
})

function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${ROUTE_PREFIX}${path}`, {
    method: 'POST',
    headers: { [GUARD_HEADER]: '1', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

describe('screen permission preflight', () => {
  it('fails closed when the helper binary is missing', async () => {
    const result = await checkScreenPermission()
    expect(result.ok).toBe(true)
    expect(result.granted).toBe(false)
    expect(result.reason).toContain('RedlineHelper')
  })

  it('reports a denying helper as not granted', async () => {
    const fake = join(home, 'fake-helper.sh')
    await writeFile(fake, '#!/bin/sh\necho \'{"ok":true,"granted":false,"reason":"denied"}\'\n')
    await chmod(fake, 0o755)
    process.env.REDLINE_HELPER_PATH = fake
    const result = await checkScreenPermission()
    expect(result).toEqual({ ok: true, granted: false, reason: '屏幕录制权限未授权' })
  })
})

describe('dsh-redline HTTP routes', () => {
  it('rejects requests without the guard header', async () => {
    const response = await fetch(`${base}${ROUTE_PREFIX}/health`)
    expect(response.status).toBe(403)
  })

  it('rejects a cross-origin request even with the guard header', async () => {
    const response = await fetch(`${base}${ROUTE_PREFIX}/health`, {
      headers: { [GUARD_HEADER]: '1', origin: 'http://evil.example' },
    })
    expect(response.status).toBe(403)
  })

  it('reports screen-recording permission through the guarded permission route', async () => {
    const granted = await fetch(`${base}${ROUTE_PREFIX}/permission`, { headers: { [GUARD_HEADER]: '1' } })
    expect(granted.status).toBe(200)
    expect(await granted.json()).toEqual({ ok: true, granted: true })

    screenAllowed = false
    const denied = await fetch(`${base}${ROUTE_PREFIX}/permission`, { headers: { [GUARD_HEADER]: '1' } })
    expect(await denied.json()).toEqual({ ok: true, granted: false, reason: '屏幕录制权限未授权' })

    const unguarded = await fetch(`${base}${ROUTE_PREFIX}/permission`)
    expect(unguarded.status).toBe(403)
  })

  it('refuses to begin a capture when screen-recording permission is denied and writes nothing', async () => {
    screenAllowed = false
    const response = await post('/capture/begin', { sessionId: 's1' })
    expect(response.status).toBe(400)
    const body = await response.json() as { ok: boolean; error: string }
    expect(body.ok).toBe(false)
    expect(body.error).toContain('屏幕录制权限未授权')
    await expect(stat(join(home, 'redline'))).rejects.toThrow()
  })

  it('answers health with the redline root', async () => {
    const response = await fetch(`${base}${ROUTE_PREFIX}/health`, { headers: { [GUARD_HEADER]: '1' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, version: 1, root: join(home, 'redline') })
  })

  it('round-trips begin, chunk, mark, undo, finish', async () => {
    const begin = await (await post('/capture/begin', { sessionId: 's1' })).json() as { captureId: string; dir: string; startedAtMonoMs: number }
    expect(typeof begin.startedAtMonoMs).toBe('number')
    const pcm = Buffer.alloc(3200)
    const wav = Buffer.concat([wavHeader(pcm.length), pcm])
    const first = wav.subarray(0, 44).toString('base64')
    const second = wav.subarray(44).toString('base64')
    expect(await (await post('/capture/chunk', { captureId: begin.captureId, index: 0, audioBase64: first })).json())
      .toEqual({ ok: true, bytes: 44 })
    expect((await post('/capture/chunk', { captureId: begin.captureId, index: 1, audioBase64: second })).status).toBe(200)
    const mark = { type: 'pen', tMs: 1200, bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }, points: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }], anchor: { text: '所述滑套' } }
    const added = await (await post('/capture/mark', { captureId: begin.captureId, mark })).json() as { ok: boolean; mark: { no: number; id: string; anchor: { text: string } } }
    expect(added.ok).toBe(true)
    expect(added.mark.no).toBe(1)
    expect(added.mark.anchor.text).toBe('所述滑套')
    const first2 = await (await post('/capture/mark', { captureId: begin.captureId, mark: { ...mark, type: 'highlight' } })).json() as { mark: { no: number } }
    expect(first2.mark.no).toBe(2)
    const undone = await (await post('/capture/undo', { captureId: begin.captureId })).json() as { ok: boolean; removed: string | null }
    expect(undone.removed).not.toBeNull()
    const finished = await (await post('/capture/finish', { captureId: begin.captureId, chunkCount: 2 })).json() as Record<string, unknown>
    expect(finished['ok']).toBe(true)
    expect(finished['audioBytes']).toBe(wav.length)
    expect(finished['marks']).toHaveLength(1)
    expect((finished['brief'] as string)).toContain('captureId：' + begin.captureId)
    expect((finished['brief'] as string)).toContain('所述滑套')
    expect(await readFile(join(begin.dir, 'audio.wav'))).toEqual(wav)
    expect(await readFile(join(begin.dir, 'summary.md'), 'utf8')).toContain('红线捕获')
    expect(JSON.parse(await readFile(join(begin.dir, 'manifest.json'), 'utf8')).status).toBe('ready')
  })

  it('rejects an invalid mark payload', async () => {
    const begin = await (await post('/capture/begin', { sessionId: 's1' })).json() as { captureId: string }
    const response = await post('/capture/mark', { captureId: begin.captureId, mark: { type: 'laser', tMs: 1, bbox: { x: 0, y: 0, w: 1, h: 1 } } })
    expect(response.status).toBe(400)
  })

  it('refuses a traversal capture id and writes nothing', async () => {
    const response = await post('/capture/begin', { sessionId: 's1' })
    const { captureId } = await response.json() as { captureId: string }
    for (const bad of ['../../etc', '../x', 'cap_20261227_1412_zzzz']) {
      const chunk = await post('/capture/chunk', { captureId: bad, index: 0, audioBase64: 'eA==' })
      expect(chunk.status).toBe(400)
      expect((await post('/capture/finish', { captureId: bad, chunkCount: 0 })).status).toBe(400)
      expect((await post('/capture/cancel', { captureId: bad })).status).toBe(400)
    }
    await expect(stat(join(home, 'redline', 'outside'))).rejects.toThrow()
    expect((await stat(captureDirOf(captureId))).isDirectory()).toBe(true)
  })

  it('rejects a chunk over the per-chunk byte limit', async () => {
    const { captureId } = await (await post('/capture/begin', {})).json() as { captureId: string }
    const big = Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64')
    const response = await post('/capture/chunk', { captureId, index: 0, audioBase64: big })
    expect(response.status).toBe(400)
  })

  it('rejects a non-canonical or empty base64 chunk', async () => {
    const { captureId } = await (await post('/capture/begin', {})).json() as { captureId: string }
    expect((await post('/capture/chunk', { captureId, index: 0, audioBase64: '' })).status).toBe(400)
    expect((await post('/capture/chunk', { captureId, index: 0, audioBase64: 'not base64!' })).status).toBe(400)
  })

  it('cancel removes the capture directory', async () => {
    const { captureId, dir } = await (await post('/capture/begin', {})).json() as { captureId: string; dir: string }
    expect((await post('/capture/cancel', { captureId })).status).toBe(200)
    await expect(stat(dir)).rejects.toThrow()
  })

  it('streams ready and finalizing progress events over the guarded SSE route', async () => {
    const controller = new AbortController()
    const response = await fetch(`${base}${ROUTE_PREFIX}/events`, {
      headers: { [GUARD_HEADER]: '1' },
      signal: controller.signal,
    })
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let buffered = ''
    const readUntil = async (needle: string): Promise<string> => {
      while (!buffered.includes(needle)) {
        const { value, done } = await reader.read()
        if (done) break
        buffered += decoder.decode(value, { stream: true })
      }
      return buffered
    }
    expect(await readUntil('event: ready')).toContain('event: ready')
    const { captureId } = await (await post('/capture/begin', { sessionId: 's1' })).json() as { captureId: string }
    const wav = Buffer.concat([wavHeader(3200), Buffer.alloc(3200)])
    expect((await post('/capture/chunk', { captureId, index: 0, audioBase64: wav.toString('base64') })).status).toBe(200)
    const finishing = post('/capture/finish', { captureId, chunkCount: 1 })
    const progress = await readUntil('event: progress')
    expect(progress).toContain('"step":"transcribe"')
    expect(progress).toContain(captureId)
    expect((await finishing).status).toBe(200)
    controller.abort()
    await new Promise((resolve) => { setTimeout(resolve, 20) })
  })

  it('reports the selected speech provider in GET /settings', async () => {
    const response = await fetch(`${base}${ROUTE_PREFIX}/settings`, { headers: { [GUARD_HEADER]: '1' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      provider: { id: 'sensevoice-local', name: 'SenseVoice 本地', location: 'host-local' },
      tools: ['redline_inspect', 'redline_zoom'],
    })
  })

  it('records mark end time, arrival time and an out-of-tolerance timing warning', async () => {
    const begin = await (await post('/capture/begin', { sessionId: 's1' })).json() as { captureId: string; dir: string }
    const mark = {
      type: 'arrow', tMs: 50000, endMs: 51000, bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
      points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.3 }],
    }
    const response = await post('/capture/mark', { captureId: begin.captureId, mark })
    expect(response.status).toBe(200)
    const stored = JSON.parse(await readFile(join(begin.dir, 'marks.json'), 'utf8')) as { endMs: number; receivedAtMs: number }[]
    expect(stored[0]!.endMs).toBe(51000)
    expect(typeof stored[0]!.receivedAtMs).toBe('number')
    const manifest = JSON.parse(await readFile(join(begin.dir, 'manifest.json'), 'utf8')) as { warnings?: string[] }
    expect(manifest.warnings?.some(w => w.includes('时间超容差'))).toBe(true)
    const invalid = await post('/capture/mark', { captureId: begin.captureId, mark: { ...mark, endMs: 100 } })
    expect(invalid.status).toBe(400)
  })

  it('does not warn when a long mark finishes near its arrival time', async () => {
    const begin = await (await post('/capture/begin', { sessionId: 's1' })).json() as { captureId: string; dir: string }
    await new Promise((resolve) => { setTimeout(resolve, 2200) })
    const mark = {
      type: 'arrow', tMs: 0, endMs: 2100, bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
      points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.3 }],
    }
    expect((await post('/capture/mark', { captureId: begin.captureId, mark })).status).toBe(200)
    const manifest = JSON.parse(await readFile(join(begin.dir, 'manifest.json'), 'utf8')) as { warnings?: string[] }
    expect(manifest.warnings?.some(w => w.includes('时间超容差')) ?? false).toBe(false)
  })

  it('accepts mark viewport, retries finalizing and marks injected', async () => {
    const begin = await (await post('/capture/begin', { sessionId: 's1' })).json() as { captureId: string; dir: string }
    const pcm = Buffer.alloc(1600)
    const wav = Buffer.concat([wavHeader(pcm.length), pcm])
    expect((await post('/capture/chunk', { captureId: begin.captureId, index: 0, audioBase64: wav.toString('base64') })).status).toBe(200)
    const mark = {
      type: 'arrow', tMs: 600, bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
      points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.3 }],
      viewport: { width: 1280, height: 800, dpr: 2, scrollX: 0, scrollY: 120, contentWidth: 640, contentHeight: 600 },
    }
    expect((await post('/capture/mark', { captureId: begin.captureId, mark })).status).toBe(200)
    expect((await post('/capture/finish', { captureId: begin.captureId, chunkCount: 1 })).status).toBe(200)
    const stored = JSON.parse(await readFile(join(begin.dir, 'marks.json'), 'utf8')) as { viewport: { dpr: number } }[]
    expect(stored[0]!.viewport.dpr).toBe(2)
    const retried = await post('/capture/retry', { captureId: begin.captureId })
    expect(retried.status).toBe(200)
    expect((await retried.json() as { ok: boolean }).ok).toBe(true)
    const injected = await post('/capture/injected', { captureId: begin.captureId })
    expect(injected.status).toBe(200)
    expect(JSON.parse(await readFile(join(begin.dir, 'manifest.json'), 'utf8')).status).toBe('injected')
  })

  it('answers 404 for unknown routes', async () => {
    const response = await fetch(`${base}${ROUTE_PREFIX}/nope`, { headers: { [GUARD_HEADER]: '1' } })
    expect(response.status).toBe(404)
  })
})

function captureDirOf(captureId: string): string {
  return join(home, 'redline', `${captureId.slice(4, 12)}-${captureId.slice(13, 17)}-${captureId.slice(-4)}`)
}
