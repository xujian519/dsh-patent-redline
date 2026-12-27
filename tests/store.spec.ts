import { mkdtemp, readFile, stat, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginCapture, cancelCapture, captureDir, finishCapture, isCaptureId, redlineRoot, storeChunk,
} from '../src/host/store'

let home: string
const previous = process.env.DSH_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-test-'))
  process.env.DSH_HOME = home
})

afterEach(async () => {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  await rm(home, { recursive: true, force: true })
})

describe('dsh-redline capture store', () => {
  it('resolves the root under DSH_HOME/redline', () => {
    expect(redlineRoot()).toBe(join(home, 'redline'))
  })

  it('rejects malformed capture ids before touching the filesystem', () => {
    for (const bad of ['../evil', 'cap_20261227_1412_zzzz', 'cap_20261227_1412_a3f1/../x', 42, undefined, '']) {
      expect(isCaptureId(bad)).toBe(false)
      expect(() => captureDir(bad as string)).toThrow()
    }
  })

  it('beginCapture creates a 0700 dir with a 0600 manifest', async () => {
    const outcome = await beginCapture({ sessionId: 's1', now: new Date('2026-12-27T14:12:00') })
    expect(isCaptureId(outcome.captureId)).toBe(true)
    expect(outcome.dir).toBe(join(home, 'redline', '20261227-1412-' + outcome.captureId.slice(-4)))
    const dirStat = await stat(outcome.dir)
    expect(dirStat.mode & 0o777).toBe(0o700)
    const manifestPath = join(outcome.dir, 'manifest.json')
    const manifestStat = await stat(manifestPath)
    expect(manifestStat.mode & 0o777).toBe(0o600)
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>
    expect(manifest).toMatchObject({ captureId: outcome.captureId, status: 'recording', sessionId: 's1' })
  })

  it('mints distinct ids for two captures begun in the same minute', async () => {
    const now = new Date('2026-12-27T14:12:00')
    const a = await beginCapture({ now })
    const b = await beginCapture({ now })
    expect(a.captureId).not.toBe(b.captureId)
  })

  it('concatenates chunks in order and cleans the parts', async () => {
    const { captureId, dir } = await beginCapture()
    expect(await storeChunk(captureId, 0, Buffer.from('RIFF'))).toBe(4)
    expect(await storeChunk(captureId, 1, Buffer.from('WAVE'))).toBe(4)
    expect(await finishCapture(captureId, 2)).toBe(8)
    expect(await readFile(join(dir, 'audio.wav'))).toEqual(Buffer.from('RIFFWAVE'))
    const audioStat = await stat(join(dir, 'audio.wav'))
    expect(audioStat.mode & 0o777).toBe(0o600)
    await expect(stat(join(dir, 'audio.wav.part-0000'))).rejects.toThrow()
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    expect(manifest['status']).toBe('recorded')
  })

  it('finish with zero chunks writes an empty audio.wav (M0 skeleton)', async () => {
    const { captureId, dir } = await beginCapture()
    expect(await finishCapture(captureId, 0)).toBe(0)
    expect((await stat(join(dir, 'audio.wav'))).size).toBe(0)
  })

  it('finish fails when a chunk is missing and leaves the manifest recording', async () => {
    const { captureId, dir } = await beginCapture()
    await expect(finishCapture(captureId, 1)).rejects.toThrow()
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    expect(manifest['status']).toBe('recording')
  })

  it('storeChunk refuses a capture directory that does not exist', async () => {
    await expect(storeChunk('cap_20261227_1412_a3f1', 0, Buffer.from('x'))).rejects.toThrow()
  })

  it('cancelCapture removes only the target directory', async () => {
    const keep = await beginCapture()
    const drop = await beginCapture()
    await writeFile(join(home, 'redline', 'keep.txt'), 'keep')
    await cancelCapture(drop.captureId)
    await expect(stat(drop.dir)).rejects.toThrow()
    expect((await stat(keep.dir)).isDirectory()).toBe(true)
    expect(await readFile(join(home, 'redline', 'keep.txt'), 'utf8')).toBe('keep')
  })

  it('cancelCapture refuses ids that escape the root', async () => {
    const outside = join(home, 'outside')
    await mkdir(outside)
    await expect(cancelCapture('../outside')).rejects.toThrow()
    expect((await stat(outside)).isDirectory()).toBe(true)
  })
})
