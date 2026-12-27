import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  return {
    ...actual,
    randomBytes: vi.fn((size: number) => Buffer.alloc(size, 0x0a)),
  }
})

import { beginCapture, captureDir } from '../src/host/store'

let home: string
const previous = process.env.DSH_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-mint-'))
  process.env.DSH_HOME = home
})

afterEach(async () => {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  await rm(home, { recursive: true, force: true })
})

describe('capture id minting', () => {
  it('fails loudly after 32 collisions instead of reusing a directory', async () => {
    await mkdir(captureDir('cap_20261227_1412_0a0a'), { recursive: true })
    await expect(beginCapture({ now: new Date(2026, 11, 27, 14, 12) }))
      .rejects.toThrow('cannot mint a unique capture id')
  })
})
