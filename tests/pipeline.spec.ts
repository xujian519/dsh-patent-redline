import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildBrief, clock, windowOf } from '../src/host/brief'
import { helperToHostOffsetMs } from '../src/host/helper'
import { cleanupExpired, recoverIncomplete } from '../src/host/store'
import { mergeOverlap, mergeWindows, transcribeWav } from '../src/host/transcribe'
import { parseWav, wavHeader, wavSlice } from '../src/host/wav'
import type { MarkRecord, TranscriptWindow } from '../src/shared/types'

let home: string
const previous = process.env.DSH_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-pipeline-'))
  process.env.DSH_HOME = home
})

afterEach(async () => {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  await rm(home, { recursive: true, force: true })
})

describe('WAV helpers', () => {
  it('writes and parses a mono PCM16 header', () => {
    const pcm = Buffer.alloc(3200, 1)
    const wav = Buffer.concat([wavHeader(pcm.length), pcm])
    const parsed = parseWav(wav)
    expect(parsed.sampleRate).toBe(16000)
    expect(parsed.pcm.equals(pcm)).toBe(true)
  })

  it('slices sample ranges into independent WAV files', () => {
    const pcm = Buffer.alloc(32000 * 2)
    for (let i = 0; i < 32000; i += 1) pcm.writeInt16LE(i % 100, i * 2)
    const slice = wavSlice(pcm, 16000, 16000, 32000)
    const parsed = parseWav(slice)
    expect(parsed.pcm.length).toBe(32000)
    expect(parsed.pcm.readInt16LE(0)).toBe(0)
  })
})

describe('transcription windows', () => {
  it('merges a repeated 1 s overlap and removes the duplicate characters', () => {
    expect(mergeOverlap('权利要求1包括所述滑套', '所述滑套与阀芯之间设有弹性件')).toBe('权利要求1包括所述滑套与阀芯之间设有弹性件')
  })

  it('joins texts without overlap using a space for Latin and nothing for CJK', () => {
    expect(mergeWindows(['hello world', 'again'])).toBe('hello world again')
    expect(mergeWindows(['第一段说话', '第二段说话'])).toBe('第一段说话第二段说话')
  })

  it('calls the provider once per 15 s window with 1 s overlap', async () => {
    const pcm = Buffer.alloc(16000 * 2 * 29) // 29 s
    const wav = Buffer.concat([wavHeader(pcm.length), pcm])
    const calls: number[] = []
    const speech = {
      resolve: (request: { audio: Uint8Array }) => {
        calls.push(parseWav(Buffer.from(request.audio)).pcm.length / 2)
        return { ...request, provider: {} }
      },
      transcribe: async () => ({ text: '测试文本', audioSeconds: 15, inferenceSeconds: 0.1 }),
      listProviders: () => [{ id: 'sensevoice-local', name: 'SenseVoice 本地', location: 'host-local' }],
      snapshot: () => ({ selection: { providerId: 'sensevoice-local' } }),
    }
    const result = await transcribeWav(wav, speech, AbortSignal.timeout(5000))
    expect(calls).toEqual([16000 * 15, 16000 * 15]) // 0-15 s, 14-29 s
    expect(result.windows.map(w => [w.startMs, w.endMs])).toEqual([[0, 15000], [14000, 29000]])
    expect(result.provider.name).toBe('SenseVoice 本地')
  })
})

describe('briefing', () => {
  const marks: MarkRecord[] = [
    { id: 'm1', no: 1, type: 'arrow', tMs: 6000, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, anchor: { claimNumber: 1, text: '所述滑套' }, frame: 'mark-01.png' },
    { id: 'm2', no: 2, type: 'region', tMs: 22000, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, anchor: { text: '螺旋弹簧' }, frameError: '未找到窗口' },
  ]
  const transcript: TranscriptWindow[] = [
    { index: 0, startMs: 0, endMs: 15000, text: '把滑套改成滑套组件' },
    { index: 1, startMs: 14000, endMs: 29000, text: '弹簧改成弹性构件' },
  ]

  it('maps marks to 15 s windows', () => {
    const assoc = windowOf(marks, transcript)
    expect(assoc.get(0)).toEqual([1])
    expect(assoc.get(1)).toEqual([2])
  })

  it('builds a plain-text brief with marks, frames and transcript', () => {
    const text = buildBrief({
      captureId: 'cap_20261227_1500_abcd', dir: '/tmp/redline/x', durationMs: 125000, marks, transcript,
      provider: { id: 'sensevoice-local', name: 'SenseVoice 本地' }, documentId: 'doc.md', documentRevision: 'deadbeef',
    })
    expect(text).toContain('红线捕获 2:05 · 2 处标记')
    expect(text).toContain('captureId：cap_20261227_1500_abcd')
    expect(text).toContain('1. 箭头 @ 0:06 · 权利要求1 · 「所述滑套」 · 关键帧 frames/mark-01.png')
    expect(text).toContain('2. 圈选 @ 0:22 · 「螺旋弹簧」 · 关键帧缺失（未找到窗口）')
    expect(text).toContain('转写供应商：SenseVoice 本地（sensevoice-local，跟随 DSH 全局语音设置）')
    expect(text).toContain('[0:00–0:15] · 关联标记 #1')
    expect(text).toContain('[0:14–0:29] · 关联标记 #2')
    expect(clock(65000)).toBe('1:05')
  })
})

describe('expiry cleanup', () => {
  it('deletes packs older than 7 days and failed packs older than 24 h', async () => {
    const root = join(home, 'redline')
    await mkdir(root, { recursive: true })
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    const recent = new Date().toISOString()
    const oldFailed = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    for (const [name, status, createdAt] of [
      ['20261201-1000-aaaa', 'ready', old],
      ['20261227-1000-bbbb', 'injected', recent],
      ['20261226-1000-cccc', 'failed', oldFailed],
      ['20261227-1000-dddd', 'failed', recent],
    ] as const) {
      await mkdir(join(root, name))
      await writeFile(join(root, name, 'manifest.json'), JSON.stringify({ status, createdAt }))
    }
    await mkdir(join(root, 'not-a-capture'))
    const removed = await cleanupExpired(new Date(), root)
    expect(removed.sort()).toEqual(['20261201-1000-aaaa', '20261226-1000-cccc'])
    expect(await readFile(join(root, '20261227-1000-bbbb', 'manifest.json'), 'utf8')).toContain('injected')
    expect(await readFile(join(root, '20261227-1000-dddd', 'manifest.json'), 'utf8')).toContain('failed')
  })
})

describe('startup recovery', () => {
  it('marks packs interrupted by an app exit as failed and leaves finished packs alone', async () => {
    const root = join(home, 'redline')
    await mkdir(root, { recursive: true })
    const createdAt = new Date().toISOString()
    for (const [name, status] of [
      ['20261227-1000-aaaa', 'recording'],
      ['20261227-1000-bbbb', 'recorded'],
      ['20261227-1000-cccc', 'finalizing'],
      ['20261227-1000-dddd', 'ready'],
      ['20261227-1000-eeee', 'injected'],
      ['20261227-1000-ffff', 'failed'],
    ] as const) {
      await mkdir(join(root, name))
      await writeFile(join(root, name, 'manifest.json'), JSON.stringify({ captureId: 'cap_x', status, createdAt }))
    }
    const marked = await recoverIncomplete(root)
    expect(marked.sort()).toEqual(['20261227-1000-aaaa', '20261227-1000-bbbb', '20261227-1000-cccc'])
    for (const name of marked) {
      const manifest = JSON.parse(await readFile(join(root, name, 'manifest.json'), 'utf8')) as { status: string; error?: string }
      expect(manifest.status).toBe('failed')
      expect(manifest.error).toContain('failed')
    }
    const ready = JSON.parse(await readFile(join(root, '20261227-1000-dddd', 'manifest.json'), 'utf8')) as { status: string }
    expect(ready.status).toBe('ready')
  })
})

describe('helper clock mapping', () => {
  it('maps helper capture time to Host time using intersected call bounds instead of the list invocation floor', () => {
    const offset = helperToHostOffsetMs({
      listInvokePerfMs: 900, listResponsePerfMs: 1050, listedTMs: 100,
      captureInvokePerfMs: 1060, captureResponsePerfMs: 1140, capturedTMs: 180, captureLatencyMs: 20,
    })
    expect(offset).toBe(925)
    expect(180 + (offset ?? 0)).toBe(1105)
  })

  it('returns undefined when the call bounds cannot describe one clock offset', () => {
    expect(helperToHostOffsetMs({
      listInvokePerfMs: 0, listResponsePerfMs: 10, listedTMs: 0,
      captureInvokePerfMs: 100, captureResponsePerfMs: 200, capturedTMs: 0, captureLatencyMs: 5,
    })).toBeUndefined()
  })
})
