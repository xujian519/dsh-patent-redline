import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { errorMessage, inspectToolDefinition, registerTools, zoomToolDefinition } from '../src/host/tools'
import { beginCapture, captureDir, writeMarks } from '../src/host/store'

let home: string
const previous = process.env.DSH_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-tools-'))
  process.env.DSH_HOME = home
})

afterEach(async () => {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  await rm(home, { recursive: true, force: true })
})

function fakeContext(): { ctx: Context; saved: { name: string; bytes: number }[] } {
  const saved: { name: string; bytes: number }[] = []
  const ctx = {
    get(key: string) {
      if (key !== 'attachments') return undefined
      return {
        saveImage: async (input: { data: Uint8Array; mediaType: 'image/png'; name: string }) => {
          saved.push({ name: input.name, bytes: input.data.length })
          return { attachmentId: 'sha256:abc', mediaType: input.mediaType, bytes: input.data.length, width: 10, height: 10, name: input.name }
        },
      }
    },
  } as unknown as Context
  return { ctx, saved }
}

function fakeContextWithoutName(): Context {
  const ctx = {
    get(key: string) {
      if (key !== 'attachments') return undefined
      return {
        saveImage: async (input: { data: Uint8Array; mediaType: 'image/png' }) => ({
          attachmentId: 'sha256:def', mediaType: input.mediaType, bytes: input.data.length, width: 10, height: 10,
        }),
      }
    },
  }
  return ctx as Partial<Context> as Context
}

const emptyContext = { get: () => undefined } as Partial<Context> as Context

async function seed(captureId: string): Promise<void> {
  const dir = captureDir(captureId)
  await mkdir(join(dir, 'frames'), { recursive: true })
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({
    version: 1, captureId, status: 'ready', createdAt: new Date().toISOString(), durationMs: 30000, marks: 1,
  }))
  await writeFile(join(dir, 'frames', 'mark-01.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  await writeFile(join(dir, 'transcript.json'), JSON.stringify({
    provider: { id: 'p', name: 'P', location: 'host-local' },
    windows: [{ startMs: 0, endMs: 15000, text: '所述滑套' }],
  }))
  await writeMarks(captureId, [{
    id: 'm_01_ab12', no: 1, type: 'arrow', tMs: 6000,
    bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
    points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.3 }],
    anchor: { text: '所述滑套' }, frame: 'mark-01.png',
  }])
}

describe('redline agent tools', () => {
  it('inspect returns marks and transcript, rejects unknown captures', async () => {
    const { captureId } = await beginCapture({ sessionId: 's1' })
    await seed(captureId)
    const tool = inspectToolDefinition() as { execute: (args: unknown) => Promise<Record<string, unknown>>; output: { render: (a: unknown, v: unknown) => { type: string; text: string }[] } }
    const value = await tool.execute({ captureId })
    expect(value['status']).toBe('ready')
    expect((value['marks'] as { id: string }[])[0]!.id).toBe('m_01_ab12')
    expect(tool.output.render({}, value)[0]!.text).toContain('所述滑套')
    await expect(tool.execute({ captureId: '../x' })).rejects.toThrow('无效的 captureId')
    await expect(tool.execute({ captureId: 'cap_20261227_1412_abcd' })).rejects.toThrow('不存在或已过期')
  })

  it('zoom returns an image block and refuses unknown marks', async () => {
    const { captureId } = await beginCapture({ sessionId: 's1' })
    await seed(captureId)
    const { ctx, saved } = fakeContext()
    const tool = zoomToolDefinition(ctx) as {
      execute: (args: unknown) => Promise<Record<string, unknown>>
      output: { render: (a: unknown, v: unknown) => { type: string; attachment?: unknown }[] }
    }
    const value = await tool.execute({ captureId, markId: 'm_01_ab12' })
    expect(saved).toEqual([{ name: 'mark-01.png', bytes: 4 }])
    const blocks = tool.output.render({}, value)
    expect(blocks).toHaveLength(2)
    expect(blocks[1]).toMatchObject({ type: 'image', attachment: { attachmentId: 'sha256:abc' } })
    await expect(tool.execute({ captureId, markId: 'm_01_ffff' })).rejects.toThrow('不存在标记')
    await expect(tool.execute({ captureId, markId: '../../etc' })).rejects.toThrow('无效的 markId')
  })

  it('inspect exposes document bindings, null fallbacks and transcript files that are missing or malformed', async () => {
    const { captureId } = await beginCapture({ sessionId: 's1' })
    await seed(captureId)
    const dir = captureDir(captureId)
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({
      captureId, status: 'ready', createdAt: new Date().toISOString(),
      documentId: 'doc-1', documentRevision: 'rev-1',
    }))
    const tool = inspectToolDefinition() as {
      execute: (args: unknown) => Promise<Record<string, unknown>>
      output: { render: (a: unknown, v: unknown) => { type: string; text: string }[] }
      isConcurrencySafe: () => boolean
    }
    expect(tool.isConcurrencySafe()).toBe(true)
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('plain')).toBe('plain')
    await expect(tool.execute({ captureId: 123 })).rejects.toThrow('captureId 必须是字符串')

    await writeFile(join(dir, 'transcript.json'), '{}')
    const emptyListed = await tool.execute({ captureId })
    expect(emptyListed['documentId']).toBe('doc-1')
    expect(emptyListed['documentRevision']).toBe('rev-1')
    expect(emptyListed['durationMs']).toBeNull()
    expect(emptyListed['transcript']).toEqual([])

    await writeFile(join(dir, 'transcript.json'), '{broken')
    expect((await tool.execute({ captureId }))['transcript']).toEqual([])

    const fallbackRender = tool.output.render({}, {
      captureId: 'cap_x', status: 'ready',
      marks: [{ id: 'm_01_ab12', no: 1, type: 'pen', tMs: 5, frameError: '没抓到' }],
      transcript: [{ startMs: 0, endMs: 15000, text: '口述' }],
    })[0]!.text
    expect(fallbackRender).toContain('时长 ? ms')
    expect(fallbackRender).toContain('缺失（没抓到）')
    expect(fallbackRender).toContain('（无文本锚点）')
    expect(fallbackRender).toContain('[0–15000ms] 口述')
    const emptyRender = tool.output.render({}, {})[0]!.text
    expect(emptyRender).toContain('标记 0 处')
    expect(emptyRender).toContain('转写窗口：')

    // Marks without anchors or frames omit those fields and render a missing-frame reason.
    await writeMarks(captureId, [{ id: 'm_01_ab12', no: 1, type: 'pen', tMs: 5, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } }])
    const bareMark = ((await tool.execute({ captureId }))['marks'] as Record<string, unknown>[])[0]!
    expect(bareMark['anchor']).toBeUndefined()
    expect(bareMark['frame']).toBeUndefined()
    expect(bareMark['frameError']).toBeUndefined()
    const bareRender = tool.output.render({}, {
      marks: [{ id: 'm_01_ab12', no: 1, type: 'pen', tMs: 5 }], transcript: [],
    })[0]!.text
    expect(bareRender).toContain('缺失（未抓取）')
    await writeMarks(captureId, [{ id: 'm_01_ab12', no: 1, type: 'pen', tMs: 5, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, frameError: '没抓到' }])
    const failedMark = ((await tool.execute({ captureId }))['marks'] as Record<string, unknown>[])[0]!
    expect(failedMark['frameError']).toBe('没抓到')

    await writeFile(join(dir, 'manifest.json'), '{broken')
    await expect(tool.execute({ captureId })).rejects.toThrow()
  })

  it('zoom reports missing or unreadable frames, missing attachments and transcript fallbacks', async () => {
    const { captureId } = await beginCapture({ sessionId: 's1' })
    await seed(captureId)
    const dir = captureDir(captureId)
    const tool = zoomToolDefinition(fakeContext().ctx) as {
      execute: (args: unknown) => Promise<Record<string, unknown>>
      output: { render: (a: unknown, v: unknown) => { type: string; text: string; attachment?: unknown }[] }
      isConcurrencySafe: () => boolean
    }
    expect(tool.isConcurrencySafe()).toBe(true)
    await expect(tool.execute({ captureId: 42, markId: 'm_01_ab12' })).rejects.toThrow('captureId 必须是字符串')

    const base = { id: 'm_01_ab12', no: 1, type: 'pen' as const, tMs: 20000, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } }
    await writeMarks(captureId, [base])
    await expect(tool.execute({ captureId, markId: 'm_01_ab12' })).rejects.toThrow('没有可用关键帧（未抓取）')

    await writeMarks(captureId, [{ ...base, frame: 'evil.png', frameError: '坏帧' }])
    await expect(tool.execute({ captureId, markId: 'm_01_ab12' })).rejects.toThrow('没有可用关键帧（坏帧）')

    await writeMarks(captureId, [{ ...base, frame: 'mark-01.png' }])
    await rm(join(dir, 'frames', 'mark-01.png'))
    await expect(tool.execute({ captureId, markId: 'm_01_ab12' })).rejects.toThrow('已不可读')

    // Restore the frame and cover an attachment service that returns no name
    // plus a mark that falls outside every transcript window (falls back to the last one).
    await writeFile(join(dir, 'frames', 'mark-01.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const noNameTool = zoomToolDefinition(fakeContextWithoutName()) as { execute: (args: unknown) => Promise<Record<string, unknown>> }
    const fallback = await noNameTool.execute({ captureId, markId: 'm_01_ab12' })
    expect(fallback['image']).toEqual({ attachmentId: 'sha256:def', mediaType: 'image/png', bytes: 4, width: 10, height: 10 })
    expect((fallback['mark'] as { window?: { text: string } }).window?.text).toBe('所述滑套')

    // Empty transcript omits the window field.
    await rm(join(dir, 'transcript.json'))
    const noTranscript = await noNameTool.execute({ captureId, markId: 'm_01_ab12' })
    expect((noTranscript['mark'] as { window?: unknown }).window).toBeUndefined()

    // Missing attachment service is a readable failure.
    const unavailable = zoomToolDefinition(emptyContext) as { execute: (args: unknown) => Promise<Record<string, unknown>> }
    await expect(unavailable.execute({ captureId, markId: 'm_01_ab12' })).rejects.toThrow('附件服务不可用')

    // Render tolerates missing mark/image payloads.
    const minimal = tool.output.render({}, { captureId: 'cap_x' })
    expect(minimal).toHaveLength(1)
    expect(minimal[0]!.text).toContain('（无文本锚点）')
  })

  it('registerTools tolerates a missing tools service and disposes both registrations', () => {
    const noop = registerTools(emptyContext)
    expect(noop()).toBeUndefined()

    const disposed: string[] = []
    const scope = {
      get(key: string) {
        if (key !== 'tools') return undefined
        return {
          register(tool: { name: string }) {
            return () => { disposed.push(tool.name) }
          },
        }
      },
    } as Partial<Context> as Context
    const dispose = registerTools(scope)
    expect(disposed).toEqual([])
    dispose()
    expect(disposed).toEqual(['redline_zoom', 'redline_inspect'])
  })
})
