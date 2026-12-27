import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { inspectToolDefinition, zoomToolDefinition } from '../src/host/tools'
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
})
