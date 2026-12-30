/**
 * Spawn the macOS Swift helper to capture keyframes of the DSH Patent window.
 *
 * The helper is a plain executable at `native/macos/build/RedlineHelper`
 * (override with `REDLINE_HELPER_PATH`). Until it is built or on non-macOS
 * hosts every capture fails with a readable reason; the pack keeps the mark.
 */
import { execFile } from 'node:child_process'
import { access, chmod, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import type { ScreenPermissionResult } from '../shared/types.ts'

export interface HelperCapture {
  readonly windowId: number
  readonly latencyMs: number
  readonly pixelWidth: number
  readonly pixelHeight: number
  readonly bytes: number
  /** Helper's actual capture time mapped onto the Host capture timeline (ms since capture start). */
  readonly frameTMs?: number
}

interface ListWindow {
  windowId: number
  owner: string
  bundleId: string
  title: string
  layer: number
  frame: { x: number; y: number; width: number; height: number }
}

function runHelper(binary: string, args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(binary, [...args], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error !== null) {
        reject(new Error(stderr.trim() || error.message))
        return
      }
      resolvePromise(stdout)
    })
  })
}

/** Candidate helper binary locations from this module outward. */
export function helperCandidates(): string[] {
  if (process.env.REDLINE_HELPER_PATH !== undefined) return [process.env.REDLINE_HELPER_PATH]
  const here = dirname(fileURLToPath(import.meta.url))
  const roots = [resolve(here, '..'), resolve(here, '..', '..'), resolve(process.cwd())]
  return roots.map(root => join(root, 'native', 'macos', 'build', 'RedlineHelper'))
}

/** Find the helper binary, or undefined when it is not built. */
export async function findHelper(): Promise<string | undefined> {
  for (const candidate of helperCandidates()) {
    try {
      await access(candidate)
      return candidate
    } catch { /* try next */ }
  }
  return undefined
}

/** Pick the largest visible (layer 0) window of DSH Patent from a helper list answer. */
export function pickAppWindow(windows: readonly ListWindow[]): ListWindow | undefined {
  const appWindows = windows.filter(w => w.layer === 0 && w.frame.width > 200 && w.frame.height > 200)
  const named = appWindows.filter(w => /DSH\s*Patent/i.test(w.owner) || /dsh[- ]?patent/i.test(w.bundleId))
  const pool = named.length > 0 ? named : appWindows
  return pool.sort((a, b) => b.frame.width * b.frame.height - a.frame.width * a.frame.height)[0]
}

/**
 * Run one permission helper command. Fails closed: a missing helper, non-macOS
 * host or unreadable answer is reported as not granted.
 */
async function queryScreenPermission(
  command: 'permission' | 'request-permission',
  timeoutMs: number,
): Promise<ScreenPermissionResult> {
  if (process.platform !== 'darwin') {
    return { ok: true, granted: false, reason: '屏幕录制抓帧仅支持 macOS' }
  }
  const binary = await findHelper()
  if (binary === undefined) {
    return { ok: true, granted: false, reason: '未找到 RedlineHelper（先运行 pnpm build:helper）' }
  }
  try {
    const answer = JSON.parse(await runHelper(binary, [command], timeoutMs)) as {
      ok?: boolean; granted?: boolean; message?: string
    }
    if (answer.ok !== true) return { ok: true, granted: false, reason: answer.message ?? '无法检查屏幕录制权限' }
    if (answer.granted !== true) return { ok: true, granted: false, reason: '屏幕录制权限未授权' }
    return { ok: true, granted: true }
  } catch (error) {
    return { ok: true, granted: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Preflight the screen-recording permission through the helper without prompting.
 * Fails closed: a missing helper, non-macOS host or unreadable answer is reported as not granted.
 */
export function checkScreenPermission(): Promise<ScreenPermissionResult> {
  return queryScreenPermission('permission', 8000)
}

/**
 * Ask macOS to prompt for screen-recording permission through the helper.
 *
 * Needed after an ad-hoc rebuild changes the app's CDHash: preflight alone
 * never registers the new code signature with TCC, so the permission can never
 * be granted again. The helper call may wait on the system alert, hence the
 * longer timeout. Still fails closed until the user actually enables access.
 */
export function requestScreenPermission(): Promise<ScreenPermissionResult> {
  return queryScreenPermission('request-permission', 60_000)
}

/** Clock samples from the two helper invocations used to map a capture timestamp onto the Host clock. */
export interface HelperClockSamples {
  readonly listInvokePerfMs: number
  readonly listResponsePerfMs: number
  readonly listedTMs: number
  readonly captureInvokePerfMs: number
  readonly captureResponsePerfMs: number
  readonly capturedTMs: number
  readonly captureLatencyMs: number
}

/**
 * Estimate `hostPerf - helperUptime` from the list and capture call bounds.
 *
 * Each helper timestamp lies within its call's `[invoke, response]` window in
 * Host time, so every window bounds the clock offset. Intersecting the list and
 * capture bounds and taking the midpoint removes the systematic underestimate
 * of anchoring only at the list invocation (which includes the whole list
 * round trip).
 */
export function helperToHostOffsetMs(samples: HelperClockSamples): number | undefined {
  const lowerList = samples.listInvokePerfMs - samples.listedTMs
  const upperList = samples.listResponsePerfMs - samples.listedTMs
  const lowerCapture = samples.captureInvokePerfMs + samples.captureLatencyMs - samples.capturedTMs
  const upperCapture = samples.captureResponsePerfMs - samples.capturedTMs
  const lower = Math.max(lowerList, lowerCapture)
  const upper = Math.min(upperList, upperCapture)
  if (!(lower <= upper)) return undefined
  return (lower + upper) / 2
}

/** Capture the main DSH Patent window into `outPath` (creates parent directories). */
export async function captureMainWindow(outPath: string, timelineStartPerfMs?: number): Promise<HelperCapture> {
  if (process.platform !== 'darwin') throw new Error('屏幕抓帧仅支持 macOS')
  const binary = await findHelper()
  if (binary === undefined) throw new Error('未找到 RedlineHelper（先运行 pnpm build:helper）')
  const listInvokePerfMs = performance.now()
  const listed = JSON.parse(await runHelper(binary, ['list'], 8000)) as {
    ok?: boolean; windows?: ListWindow[]; message?: string; tMs?: number
  }
  const listResponsePerfMs = performance.now()
  if (listed.ok !== true || listed.windows === undefined) throw new Error(listed.message ?? '无法列出窗口')
  const target = pickAppWindow(listed.windows)
  if (target === undefined) throw new Error('未找到 DSH Patent 主窗口')
  await mkdir(dirname(outPath), { recursive: true, mode: 0o700 })
  const captureInvokePerfMs = performance.now()
  const captured = JSON.parse(await runHelper(binary, ['capture', '--window', String(target.windowId), '--out', outPath], 12000)) as {
    ok?: boolean; message?: string; windowId?: number; captureLatencyMs?: number; pixelWidth?: number; pixelHeight?: number; bytes?: number
    tMs?: number; requestedAtMs?: number
  }
  const captureResponsePerfMs = performance.now()
  if (captured.ok !== true) throw new Error(captured.message ?? '抓帧失败')
  await chmod(outPath, 0o600)
  let frameTMs: number | undefined
  if (timelineStartPerfMs !== undefined && typeof captured.tMs === 'number' && typeof listed.tMs === 'number'
    && typeof captured.captureLatencyMs === 'number') {
    const offset = helperToHostOffsetMs({
      listInvokePerfMs, listResponsePerfMs, listedTMs: listed.tMs,
      captureInvokePerfMs, captureResponsePerfMs, capturedTMs: captured.tMs,
      captureLatencyMs: captured.captureLatencyMs,
    })
    if (offset !== undefined) frameTMs = Math.max(0, Math.round(captured.tMs + offset - timelineStartPerfMs))
  }
  return {
    windowId: captured.windowId ?? target.windowId,
    latencyMs: captured.captureLatencyMs ?? 0,
    pixelWidth: captured.pixelWidth ?? 0,
    pixelHeight: captured.pixelHeight ?? 0,
    bytes: captured.bytes ?? 0,
    ...(frameTMs === undefined ? {} : { frameTMs }),
  }
}
