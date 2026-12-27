import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addMark, finalizeCapture, markInjected, retryFinalize, undoLastMark, validateMarkInput,
} from '../src/host/finalize'
import {
  beginCapture, captureDir, finishCapture, readManifest, readMarks, storeChunk, writeMarks,
} from '../src/host/store'
import type { MarkInput } from '../src/shared/types'
import { wavHeader } from '../src/host/wav'

let home: string
const previousHome = process.env.DSH_HOME
const previousHelper = process.env.REDLINE_HELPER_PATH
const previousTms = process.env.FAKE_HELPER_WITH_TMS

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-finalize-'))
  process.env.DSH_HOME = home
  process.env.REDLINE_HELPER_PATH = join(home, 'missing-helper')
  delete process.env.FAKE_HELPER_WITH_TMS
})

afterEach(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (previousHelper === undefined) delete process.env.REDLINE_HELPER_PATH
  else process.env.REDLINE_HELPER_PATH = previousHelper
  if (previousTms === undefined) delete process.env.FAKE_HELPER_WITH_TMS
  else process.env.FAKE_HELPER_WITH_TMS = previousTms
  await rm(home, { recursive: true, force: true })
})

async function installCaptureHelper(): Promise<void> {
  const path = join(home, 'fake-helper.cjs')
  const body = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === 'list') {
  process.stdout.write(JSON.stringify({
    ok: true, tMs: 1000000,
    windows: [{ windowId: 5, owner: 'DSH Patent', bundleId: 'com.deepseek.harness', title: 'main', layer: 0, frame: { x: 0, y: 0, width: 1400, height: 900 } }],
  }))
  process.exit(0)
}
if (args[0] === 'capture') {
  const out = args[args.indexOf('--out') + 1]
  fs.writeFileSync(out, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const payload = { ok: true, windowId: 5, captureLatencyMs: 5, pixelWidth: 2800, pixelHeight: 1800, bytes: 4 }
  if (process.env.FAKE_HELPER_WITH_TMS !== '0') payload.tMs = 1000200
  process.stdout.write(JSON.stringify(payload))
  process.exit(0)
}
process.exit(2)
`
  await writeFile(path, body)
  await chmod(path, 0o755)
  process.env.REDLINE_HELPER_PATH = path
}

function sampleMark(overrides: Partial<MarkInput> = {}): MarkInput {
  return {
    type: 'pen',
    tMs: 2000,
    bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
    points: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }],
    ...overrides,
  }
}

describe('validateMarkInput', () => {
  it('rejects non-object marks and every malformed field', () => {
    for (const value of [null, 'mark', [], 42]) {
      expect(() => validateMarkInput(value)).toThrow('mark must be an object')
    }
    expect(() => validateMarkInput({ type: 5, tMs: 0, bbox: { x: 0, y: 0, w: 1, h: 1 } })).toThrow('invalid mark type')
    expect(() => validateMarkInput({ type: 'laser', tMs: 0, bbox: { x: 0, y: 0, w: 1, h: 1 } })).toThrow('invalid mark type')
    expect(() => validateMarkInput({ type: 'pen', tMs: -1, bbox: { x: 0, y: 0, w: 1, h: 1 } })).toThrow('invalid mark tMs')
    expect(() => validateMarkInput({ type: 'pen', tMs: Number.NaN, bbox: { x: 0, y: 0, w: 1, h: 1 } })).toThrow('invalid mark tMs')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, endMs: 5, bbox: { x: 0, y: 0, w: 1, h: 1 } })).toThrow('invalid mark endMs')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, endMs: '20', bbox: { x: 0, y: 0, w: 1, h: 1 } })).toThrow('invalid mark endMs')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: null })).toThrow('invalid mark bbox')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1 } })).toThrow('invalid mark bbox')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 }, points: 'x' })).toThrow('invalid mark points')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 }, points: [null] })).toThrow('invalid mark points')
    expect(() => validateMarkInput({
      type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 },
      points: Array.from({ length: 2001 }, () => ({ x: 0, y: 0 })),
    })).toThrow('invalid mark points')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 }, anchor: 'x' })).toThrow('invalid mark anchor')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 }, anchor: [] })).toThrow('invalid mark anchor')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 }, viewport: 'x' })).toThrow('invalid mark viewport')
    expect(() => validateMarkInput({ type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 }, viewport: [] })).toThrow('invalid mark viewport')
    expect(() => validateMarkInput({
      type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 1, h: 1 },
      viewport: { width: 1, height: 2, dpr: 2, scrollX: 0, scrollY: 0, contentWidth: 1 },
    })).toThrow('invalid mark viewport')
  })

  it('normalizes optional points, anchor fields and viewport values', () => {
    const long = 'a'.repeat(600)
    const mark = validateMarkInput({
      type: 'arrow', tMs: 10.6, endMs: 20.4, bbox: { x: 0, y: 0, w: 1, h: 1 },
      points: [{ x: 0.1, y: 0.2, extra: true }],
      anchor: {
        text: long, selector: long, paragraphId: long, documentRevision: long,
        claimNumber: 2.9, ignored: 'x',
      },
      viewport: { width: 1280, height: 800, dpr: 2, scrollX: 0, scrollY: 120, contentWidth: 640, contentHeight: 600 },
      extra: 'dropped',
    })
    expect(mark.tMs).toBe(11)
    expect(mark.endMs).toBe(20)
    expect(mark.points).toEqual([{ x: 0.1, y: 0.2 }])
    expect(mark.anchor).toEqual({
      text: 'a'.repeat(500), selector: 'a'.repeat(500), paragraphId: 'a'.repeat(120),
      documentRevision: 'a'.repeat(120), claimNumber: 2,
    })
    expect(mark.viewport).toEqual({ width: 1280, height: 800, dpr: 2, scrollX: 0, scrollY: 120, contentWidth: 640, contentHeight: 600 })
    expect('extra' in mark).toBe(false)

    const minimal = validateMarkInput({ type: 'pen', tMs: 0, bbox: { x: 0, y: 0, w: 1, h: 1 }, anchor: null, viewport: null })
    expect(minimal.anchor).toBeUndefined()
    expect(minimal.viewport).toBeUndefined()
    expect(minimal.endMs).toBeUndefined()

    const dropped = validateMarkInput({
      type: 'pen', tMs: 0, bbox: { x: 0, y: 0, w: 1, h: 1 },
      anchor: { text: 5, claimNumber: 0 },
    })
    expect(dropped.anchor).toEqual({})
  })
})

describe('mark pipeline', () => {
  it('captures a keyframe and maps its time onto the capture timeline', async () => {
    await installCaptureHelper()
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(2000)
      .mockReturnValueOnce(2100)
      .mockReturnValueOnce(2200)
      .mockReturnValueOnce(2300)
      .mockReturnValueOnce(2400)
    const { captureId } = await beginCapture()
    const record = await addMark(captureId, sampleMark())
    expect(record.no).toBe(1)
    expect(record.id).toMatch(/^m_01_[0-9a-f]{4}$/)
    expect(record.frame).toBe('mark-01.png')
    expect(record.frameLatencyMs).toBe(5)
    expect(record.frameTMs).toBe(1353)
    expect(record.receivedAtMs).toBe(1000)
    expect(record.frameError).toBeUndefined()
    expect(await readFile(join(captureDir(captureId), 'frames', 'mark-01.png'))).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    await expect(undoLastMark(captureId)).resolves.toBe(record.id)
    expect(await readMarks(captureId)).toEqual([])
    await expect(stat(join(captureDir(captureId), 'frames', 'mark-01.png'))).rejects.toThrow()
    await expect(undoLastMark(captureId)).resolves.toBeNull()
  })

  it('keeps a capture failed-free when the helper returns no capture timestamp', async () => {
    await installCaptureHelper()
    process.env.FAKE_HELPER_WITH_TMS = '0'
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(2000)
      .mockReturnValue(2500)
    const { captureId } = await beginCapture()
    const record = await addMark(captureId, sampleMark())
    expect(record.frame).toBe('mark-01.png')
    expect(record.frameTMs).toBeUndefined()
  })

  it('records a frame error, warns once on out-of-tolerance arrival and works without an in-memory clock', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(5000)
    const { captureId } = await beginCapture()
    const first = await addMark(captureId, sampleMark({ tMs: 1000 }))
    expect(first.frameError).toContain('RedlineHelper')
    expect(first.receivedAtMs).toBe(5000)
    expect((await readManifest(captureId)).warnings).toHaveLength(1)

    await undoLastMark(captureId)
    const second = await addMark(captureId, sampleMark({ tMs: 1000 }))
    expect(second.no).toBe(1)
    expect((await readManifest(captureId)).warnings).toHaveLength(1)

    // A pack left over from an earlier Host process has no clock entry.
    const seededId = 'cap_20261227_1412_abcd'
    const dir = captureDir(seededId)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({
      schemaVersion: 1, captureId: seededId, status: 'recording', createdAt: new Date().toISOString(),
    }))
    const seeded = await addMark(seededId, sampleMark())
    expect(seeded.receivedAtMs).toBeUndefined()
    expect(seeded.frameError).toBeDefined()
  })
})

describe('finalizing and injection status', () => {
  it('marks a pack failed with a readable message when speech is unavailable', async () => {
    const { captureId } = await beginCapture()
    await expect(finalizeCapture(captureId, 0, undefined))
      .rejects.toThrow('生成捕获包失败（未注入任何内容）：DSH 语音转写服务不可用')
    const manifest = await readManifest(captureId)
    expect(manifest.status).toBe('failed')
    expect(manifest.error).toContain('speechToText')

    // Retrying a failed pack without speech keeps it failed and never injectable.
    await expect(retryFinalize(captureId, undefined)).rejects.toThrow('DSH 语音转写服务不可用')
    await markInjected(captureId)
    expect((await readManifest(captureId)).status).toBe('failed')
  })

  it('passes an explicit abort signal and progress events while finalizing bound captures', async () => {
    const pcm = Buffer.alloc(3200)
    const wav = Buffer.concat([wavHeader(pcm.length), pcm])
    const speech = {
      resolve: (request: { audio: Uint8Array }) => ({ ...request, provider: {} }),
      transcribe: async () => ({ text: '所述滑套', audioSeconds: 0.2, inferenceSeconds: 0.05 }),
      listProviders: () => [{ id: 'p', name: 'P', location: 'host-local' }],
      snapshot: () => ({ selection: { providerId: 'p' } }),
    }
    const { captureId } = await beginCapture({ sessionId: 's1', documentId: 'doc-1', documentRevision: 'rev-1' })
    await storeChunk(captureId, 0, wav)
    const progress: { step: string; done: number; total: number }[] = []
    const result = await finalizeCapture(
      captureId, 1, speech, AbortSignal.timeout(5000),
      (step, done, total) => { progress.push({ step, done, total }) },
    )
    expect(result.ok).toBe(true)
    expect(result.brief).toContain('文档：doc-1')
    expect(result.brief).toContain('版本：rev-1')
    expect(result.brief).toContain('会话：s1')
    expect(progress).toEqual([
      { step: 'transcribe', done: 1, total: 1 },
      { step: 'brief', done: 0, total: 1 },
      { step: 'brief', done: 1, total: 1 },
    ])
    expect((await readManifest(captureId)).status).toBe('ready')
    await markInjected(captureId)
    expect((await readManifest(captureId)).status).toBe('injected')
    await markInjected(captureId)
    expect((await readManifest(captureId)).status).toBe('injected')
  })

  it('does not inject a pack that is still recording', async () => {
    const { captureId } = await beginCapture()
    await markInjected(captureId)
    expect((await readManifest(captureId)).status).toBe('recording')
  })

  it('undoes a frame-less mark without touching frames', async () => {
    const { captureId } = await beginCapture()
    await writeMarks(captureId, [{
      id: 'm_01_ab12', no: 1, type: 'pen', tMs: 5, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 },
    }])
    await expect(undoLastMark(captureId)).resolves.toBe('m_01_ab12')
    expect(await readMarks(captureId)).toEqual([])
    await expect(finishCapture(captureId, 0)).resolves.toBe(0)
    expect((await readManifest(captureId)).status).toBe('recorded')
  })
})
