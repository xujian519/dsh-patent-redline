import { mkdtemp, readFile, stat, writeFile, rm, mkdir, symlink, utimes } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginCapture, cancelCapture, captureDir, captureFilePath, cleanupExpired, finishCapture, isCaptureId,
  patchManifest, readManifest, readMarks, recoverIncomplete, redlineRoot, removeCaptureFile, storeChunk,
  writeCaptureFile, writeMarks,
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
  it('resolves the root under DSH_HOME/redline and falls back to ~/.dsh', () => {
    expect(redlineRoot()).toBe(join(home, 'redline'))
    const saved = process.env.DSH_HOME
    delete process.env.DSH_HOME
    try {
      expect(redlineRoot()).toBe(join(homedir(), '.dsh', 'redline'))
    } finally {
      if (saved !== undefined) process.env.DSH_HOME = saved
    }
  })

  it('mints zero-padded ids from the local calendar stamp', async () => {
    const { captureId } = await beginCapture({ now: new Date(2026, 0, 2, 3, 4) })
    expect(captureId).toMatch(/^cap_20260102_0304_[0-9a-f]{4}$/)
  })

  it('persists optional document bindings in the manifest', async () => {
    const { captureId, dir } = await beginCapture({ documentId: 'doc-1', documentRevision: 'rev-2' })
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    expect(manifest).toMatchObject({ documentId: 'doc-1', documentRevision: 'rev-2' })
    await patchManifest(captureId, { durationMs: 1000 })
    expect((await readManifest(captureId)).durationMs).toBe(1000)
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

  it('rejects out-of-range chunk indexes and chunk counts', async () => {
    const { captureId } = await beginCapture()
    for (const index of [-1, 1.5, 10000]) {
      await expect(storeChunk(captureId, index, Buffer.from('x'))).rejects.toThrow('invalid chunk index')
    }
    for (const count of [-1, 1.5, 10001, Number.NaN]) {
      await expect(finishCapture(captureId, count)).rejects.toThrow('invalid chunk count')
    }
  })

  it('reads missing marks as empty and rethrows unreadable marks', async () => {
    const { captureId, dir } = await beginCapture()
    expect(await readMarks(captureId)).toEqual([])
    await writeFile(join(dir, 'marks.json'), '{broken')
    await expect(readMarks(captureId)).rejects.toThrow()
  })

  it('writes and removes pack files inside the capture directory', async () => {
    const { captureId, dir } = await beginCapture()
    expect(captureFilePath(captureId, 'summary.md')).toBe(join(dir, 'summary.md'))
    await writeCaptureFile(captureId, 'summary.md', 'hello\n')
    expect(await readFile(join(dir, 'summary.md'), 'utf8')).toBe('hello\n')
    expect((await stat(join(dir, 'summary.md'))).mode & 0o777).toBe(0o600)
    await removeCaptureFile(captureId, 'summary.md')
    await removeCaptureFile(captureId, 'missing.md')
    await expect(stat(join(dir, 'summary.md'))).rejects.toThrow()
    await writeMarks(captureId, [])
    expect(await readMarks(captureId)).toEqual([])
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

  it('returns an empty cleanup list when the root is missing and rethrows other root errors', async () => {
    expect(await cleanupExpired(new Date(), join(home, 'missing-root'))).toEqual([])
    const notDir = join(home, 'root-is-file')
    await writeFile(notDir, 'x')
    await expect(cleanupExpired(new Date(), notDir)).rejects.toThrow()
  })

  it('falls back to directory mtime for unreadable manifests and skips dangling links', async () => {
    const root = join(home, 'redline')
    await mkdir(root, { recursive: true })
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
    const oldDir = join(root, '20261201-1000-eeee')
    await mkdir(oldDir)
    await writeFile(join(oldDir, 'manifest.json'), '{broken')
    await utimes(oldDir, old, old)
    const badDateDir = join(root, '20261227-1000-ffff')
    await mkdir(badDateDir)
    await writeFile(join(badDateDir, 'manifest.json'), JSON.stringify({ status: 'ready', createdAt: 'not-a-date' }))
    await symlink(join(root, 'missing-target'), join(root, '20261201-1000-1111'))
    const removed = await cleanupExpired(new Date(), root)
    expect(removed).toEqual(['20261201-1000-eeee'])
    await expect(stat(oldDir)).rejects.toThrow()
    expect((await stat(badDateDir)).isDirectory()).toBe(true)
  })

  it('skips missing roots, non-capture entries and malformed manifests during recovery', async () => {
    expect(await recoverIncomplete(join(home, 'missing-root'))).toEqual([])
    const notDir = join(home, 'root-is-file')
    await writeFile(notDir, 'x')
    await expect(recoverIncomplete(notDir)).rejects.toThrow()

    const root = join(home, 'redline')
    await mkdir(join(root, 'not-a-capture'), { recursive: true })
    await mkdir(join(root, '20261227-1000-aaaa'))
    await writeFile(join(root, '20261227-1000-aaaa', 'manifest.json'), '{broken')
    await mkdir(join(root, '20261227-1000-bbbb'))
    await writeFile(join(root, '20261227-1000-bbbb', 'manifest.json'), JSON.stringify({ status: 'recording' }))
    const marked = await recoverIncomplete(root)
    expect(marked).toEqual(['20261227-1000-bbbb'])
    expect((await readManifest('cap_20261227_1000_bbbb')).status).toBe('failed')
  })
})
