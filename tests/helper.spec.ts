import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureMainWindow, checkScreenPermission, findHelper, helperCandidates, pickAppWindow, requestScreenPermission,
} from '../src/host/helper'

interface ScriptOptions {
  readonly permission?: unknown
  readonly requestPermission?: unknown
  readonly list?: unknown
  readonly capture?: unknown
  readonly stderr?: string
  readonly exitCode?: number
  readonly writeBytes?: number
  readonly invalidJson?: boolean
}

let dir: string
const previous = process.env.REDLINE_HELPER_PATH

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-redline-helper-'))
})

afterEach(async () => {
  if (previous === undefined) delete process.env.REDLINE_HELPER_PATH
  else process.env.REDLINE_HELPER_PATH = previous
  await rm(dir, { recursive: true, force: true })
})

async function installHelper(options: ScriptOptions): Promise<string> {
  const path = join(dir, 'fake-helper.cjs')
  const body = `#!/usr/bin/env node
const fs = require('node:fs')
const options = ${JSON.stringify(options)}
const args = process.argv.slice(2)
if (options.stderr !== undefined) process.stderr.write(options.stderr)
if (options.exitCode !== undefined) process.exit(options.exitCode)
if (args[0] === 'permission') {
  process.stdout.write(options.invalidJson ? 'not json' : JSON.stringify(options.permission))
  process.exit(0)
}
if (args[0] === 'request-permission') {
  process.stdout.write(JSON.stringify(options.requestPermission))
  process.exit(0)
}
if (args[0] === 'list') {
  process.stdout.write(JSON.stringify(options.list))
  process.exit(0)
}
if (args[0] === 'capture') {
  const out = args[args.indexOf('--out') + 1]
  fs.writeFileSync(out, Buffer.alloc(options.writeBytes ?? 0, 7))
  process.stdout.write(JSON.stringify(options.capture))
  process.exit(0)
}
process.exit(2)
`
  await writeFile(path, body)
  await chmod(path, 0o755)
  return path
}

async function withPlatform<T>(platform: NodeJS.Platform, run: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  try {
    return await run()
  } finally {
    if (descriptor !== undefined) Object.defineProperty(process, 'platform', descriptor)
  }
}

const appWindow = {
  windowId: 7, owner: 'DSH Patent', bundleId: 'com.deepseek.harness', title: 'main',
  layer: 0, frame: { x: 0, y: 0, width: 1400, height: 900 },
}

describe('helper discovery', () => {
  it('prefers REDLINE_HELPER_PATH and otherwise searches outward from the module', async () => {
    delete process.env.REDLINE_HELPER_PATH
    const candidates = helperCandidates()
    expect(candidates).toHaveLength(3)
    expect(candidates.every(candidate => candidate.endsWith(join('native', 'macos', 'build', 'RedlineHelper')))).toBe(true)
    expect(candidates[2]).toBe(join(process.cwd(), 'native', 'macos', 'build', 'RedlineHelper'))

    process.env.REDLINE_HELPER_PATH = join(dir, 'custom-helper')
    expect(helperCandidates()).toEqual([join(dir, 'custom-helper')])
  })

  it('finds an executable helper or reports none', async () => {
    const helper = await installHelper({ permission: { ok: true, granted: true } })
    process.env.REDLINE_HELPER_PATH = helper
    expect(await findHelper()).toBe(helper)

    process.env.REDLINE_HELPER_PATH = join(dir, 'missing-helper')
    expect(await findHelper()).toBeUndefined()
  })
})

describe('pickAppWindow', () => {
  it('keeps large layer-0 windows, prefers DSH Patent owners and picks the largest', () => {
    const windows = [
      { ...appWindow, windowId: 1, owner: 'Safari', bundleId: 'com.apple.Safari', frame: { x: 0, y: 0, width: 3000, height: 2000 } },
      { ...appWindow, windowId: 2, owner: 'DSH Patent', frame: { x: 0, y: 0, width: 1000, height: 800 } },
      { ...appWindow, windowId: 3, owner: 'DSH Patent', frame: { x: 0, y: 0, width: 1200, height: 900 } },
      { ...appWindow, windowId: 4, owner: 'DSH Patent', layer: 3, frame: { x: 0, y: 0, width: 4000, height: 4000 } },
      { ...appWindow, windowId: 5, owner: 'DSH Patent', frame: { x: 0, y: 0, width: 50, height: 50 } },
    ]
    expect(pickAppWindow(windows)?.windowId).toBe(3)
  })

  it('matches a dsh-patent bundle id and falls back to the largest layer-0 window', () => {
    const byBundle = [
      { ...appWindow, windowId: 1, owner: 'Electron', bundleId: 'com.example.dsh-patent', frame: { x: 0, y: 0, width: 500, height: 500 } },
      { ...appWindow, windowId: 2, owner: 'Safari', bundleId: 'com.apple.Safari', frame: { x: 0, y: 0, width: 900, height: 900 } },
    ]
    expect(pickAppWindow(byBundle)?.windowId).toBe(1)

    const unnamed = [
      { ...appWindow, windowId: 1, owner: 'Other', bundleId: 'com.other', frame: { x: 0, y: 0, width: 900, height: 700 } },
      { ...appWindow, windowId: 2, owner: 'Other', bundleId: 'com.other', frame: { x: 0, y: 0, width: 400, height: 400 } },
    ]
    expect(pickAppWindow(unnamed)?.windowId).toBe(1)
    expect(pickAppWindow([])).toBeUndefined()
  })
})

describe('checkScreenPermission', () => {
  it('rejects non-macOS hosts without running the helper', async () => {
    await withPlatform('linux', async () => {
      expect(await checkScreenPermission()).toEqual({ ok: true, granted: false, reason: '屏幕录制抓帧仅支持 macOS' })
    })
  })

  it('reports granted when the helper agrees', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({ permission: { ok: true, granted: true } })
    expect(await checkScreenPermission()).toEqual({ ok: true, granted: true })
  })

  it('uses helper messages and fallbacks when permission is missing', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({ permission: { ok: false, message: 'helper says no' } })
    expect(await checkScreenPermission()).toEqual({ ok: true, granted: false, reason: 'helper says no' })

    process.env.REDLINE_HELPER_PATH = await installHelper({ permission: { ok: false } })
    expect(await checkScreenPermission()).toEqual({ ok: true, granted: false, reason: '无法检查屏幕录制权限' })

    process.env.REDLINE_HELPER_PATH = await installHelper({ permission: { ok: true } })
    expect(await checkScreenPermission()).toEqual({ ok: true, granted: false, reason: '屏幕录制权限未授权' })
  })

  it('fails closed on unreadable output and helper crashes', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({ invalidJson: true })
    const invalid = await checkScreenPermission()
    expect(invalid.ok).toBe(true)
    expect(invalid.granted).toBe(false)
    expect(invalid.reason).toBeTruthy()

    process.env.REDLINE_HELPER_PATH = await installHelper({ exitCode: 3, stderr: 'permission crashed\n' })
    expect(await checkScreenPermission()).toEqual({ ok: true, granted: false, reason: 'permission crashed' })

    process.env.REDLINE_HELPER_PATH = await installHelper({ exitCode: 4 })
    const crashed = await checkScreenPermission()
    expect(crashed.granted).toBe(false)
    expect(crashed.reason).toBeTruthy()

    process.env.REDLINE_HELPER_PATH = await installHelper({ permission: { ok: true, granted: true } })
    vi.spyOn(JSON, 'parse').mockImplementationOnce(() => { throw 'raw failure' })
    expect(await checkScreenPermission()).toEqual({ ok: true, granted: false, reason: 'raw failure' })
  })
})

describe('requestScreenPermission', () => {
  it('invokes the request command and reports its granted answer', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({ requestPermission: { ok: true, granted: true } })
    expect(await requestScreenPermission()).toEqual({ ok: true, granted: true })
  })

  it('stays not granted when the user has not enabled access yet', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({ requestPermission: { ok: true, granted: false } })
    expect(await requestScreenPermission()).toEqual({ ok: true, granted: false, reason: '屏幕录制权限未授权' })
  })
})

describe('captureMainWindow', () => {
  it('throws on non-macOS hosts and when the helper is missing', async () => {
    await withPlatform('linux', async () => {
      await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('屏幕抓帧仅支持 macOS')
    })
    process.env.REDLINE_HELPER_PATH = join(dir, 'missing-helper')
    await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('未找到 RedlineHelper')
  })

  it('surfaces list failures with helper messages and fallbacks', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({ list: { ok: false, message: 'list failed' } })
    await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('list failed')

    process.env.REDLINE_HELPER_PATH = await installHelper({ list: { ok: false } })
    await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('无法列出窗口')

    process.env.REDLINE_HELPER_PATH = await installHelper({ list: { ok: true, windows: [] } })
    await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('未找到 DSH Patent 主窗口')
  })

  it('surfaces capture failures with helper messages and fallbacks', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({
      list: { ok: true, windows: [appWindow] },
      capture: { ok: false, message: 'capture failed' },
    })
    await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('capture failed')

    process.env.REDLINE_HELPER_PATH = await installHelper({
      list: { ok: true, windows: [appWindow] },
      capture: { ok: false },
    })
    await expect(captureMainWindow(join(dir, 'out.png'))).rejects.toThrow('抓帧失败')
  })

  it('writes the keyframe with 0600 and maps the helper clock onto the Host timeline', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({
      list: { ok: true, tMs: 1_000_000, windows: [appWindow] },
      capture: {
        ok: true, windowId: 9, captureLatencyMs: 5, pixelWidth: 2800, pixelHeight: 1800, bytes: 3,
        tMs: 1_000_200,
      },
      writeBytes: 3,
    })
    const now = vi.spyOn(performance, 'now')
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(1100)
      .mockReturnValueOnce(1200)
      .mockReturnValueOnce(1300)
    const out = join(dir, 'nested', 'frames', 'mark-01.png')
    const result = await captureMainWindow(out, 0)
    expect(now).toHaveBeenCalledTimes(4)
    expect(result.windowId).toBe(9)
    expect(result.latencyMs).toBe(5)
    expect(result.pixelWidth).toBe(2800)
    expect(result.pixelHeight).toBe(1800)
    expect(result.bytes).toBe(3)
    expect(result.frameTMs).toBe(1253)
    expect(await readFile(out)).toEqual(Buffer.alloc(3, 7))
    expect((await stat(out)).mode & 0o777).toBe(0o600)

    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(1100)
      .mockReturnValueOnce(1200)
      .mockReturnValueOnce(1300)
    const clamped = await captureMainWindow(join(dir, 'late.png'), 1_000_000)
    expect(clamped.frameTMs).toBe(0)
  })

  it('omits defaults when the helper answer lacks optional fields', async () => {
    process.env.REDLINE_HELPER_PATH = await installHelper({
      list: { ok: true, windows: [appWindow] },
      capture: { ok: true },
    })
    const result = await captureMainWindow(join(dir, 'minimal.png'))
    expect(result).toEqual({ windowId: 7, latencyMs: 0, pixelWidth: 0, pixelHeight: 0, bytes: 0 })

    process.env.REDLINE_HELPER_PATH = await installHelper({
      list: { ok: true, windows: [appWindow] },
      capture: { ok: true, captureLatencyMs: 2 },
    })
    const withoutTimestamps = await captureMainWindow(join(dir, 'no-timestamps.png'), performance.now())
    expect(withoutTimestamps.frameTMs).toBeUndefined()
    expect(withoutTimestamps.latencyMs).toBe(2)
  })
})
