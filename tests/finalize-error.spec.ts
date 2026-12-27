import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/host/helper', () => ({
  captureMainWindow: vi.fn(),
}))

vi.mock('../src/host/brief', () => ({
  buildBrief: vi.fn(),
}))

import { captureMainWindow } from '../src/host/helper'
import { buildBrief } from '../src/host/brief'
import { addMark, finalizeCapture } from '../src/host/finalize'
import { beginCapture, readManifest, storeChunk } from '../src/host/store'
import { wavHeader } from '../src/host/wav'

let home: string
const previous = process.env.DSH_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-finalize-error-'))
  process.env.DSH_HOME = home
})

afterEach(async () => {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  await rm(home, { recursive: true, force: true })
})

describe('non-Error rejection handling', () => {
  it('records a non-Error frame failure as text', async () => {
    vi.mocked(captureMainWindow).mockRejectedValueOnce('helper-string')
    const { captureId } = await beginCapture()
    const record = await addMark(captureId, {
      type: 'pen', tMs: 0, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 },
    })
    expect(record.frameError).toBe('helper-string')
  })

  it('surfaces non-Error finalizing failures as text and marks the pack failed', async () => {
    const pcm = Buffer.alloc(320)
    const speech = {
      resolve: (request: { audio: Uint8Array }) => request,
      transcribe: async () => ({ text: '口述', audioSeconds: 0.02, inferenceSeconds: 0.01 }),
      listProviders: () => [{ id: 'p', name: 'P', location: 'host-local' }],
      snapshot: () => ({ selection: { providerId: 'p' } }),
    }
    const { captureId } = await beginCapture()
    await storeChunk(captureId, 0, Buffer.concat([wavHeader(pcm.length), pcm]))
    vi.mocked(buildBrief).mockImplementationOnce(() => { throw 'brief-string' })
    await expect(finalizeCapture(captureId, 1, speech)).rejects.toThrow('生成捕获包失败（未注入任何内容）：brief-string')
    const manifest = await readManifest(captureId)
    expect(manifest.status).toBe('failed')
    expect(manifest.error).toBe('brief-string')
  })
})
