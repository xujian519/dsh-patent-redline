// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { RedlineActions } from '../src/client/actions'
import type { RedlineState, FinishedCapture } from '../src/client/state'
import type { FinishCaptureResult, MarkInput, MarkRecord, ProgressEvent } from '../src/shared/types'

vi.mock('../src/client/host-api', () => ({
  beginCapture: vi.fn(),
  cancelCapture: vi.fn(),
  checkScreenPermission: vi.fn(),
  fetchSettings: vi.fn(),
  finishCapture: vi.fn(),
  markCapture: vi.fn(),
  markCaptureInjected: vi.fn(),
  requestScreenPermission: vi.fn(),
  retryCapture: vi.fn(),
  subscribeProgress: vi.fn(),
  undoMark: vi.fn(),
  uploadChunk: vi.fn(),
}))

vi.mock('../src/client/audio', () => ({
  CHUNK_SECONDS: 30,
  encodeWav: vi.fn(),
  splitWavChunks: vi.fn(),
  startMicCapture: vi.fn(),
  toBase64: vi.fn(),
}))

vi.mock('../src/client/doc-target', () => ({
  anchorAtPoint: vi.fn(),
  findDocRegion: vi.fn(),
}))

interface CapturedSlot {
  readonly name: string
  readonly options: Record<string, unknown>
  readonly component: unknown
  readonly dispose: ReturnType<typeof vi.fn>
}

interface EffectRecord {
  readonly label: string | undefined
  readonly dispose: () => void
}

const flush = async (rounds = 8): Promise<void> => {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
}

function makeMic(stop: () => Promise<Float32Array> = async () => new Float32Array([0.1, 0.2])) {
  return { stop: vi.fn(stop), dispose: vi.fn() }
}

function region() {
  const root = document.createElement('div')
  document.body.appendChild(root)
  return { left: 10, top: 20, width: 300, height: 200, documentId: 'doc-1', documentRevision: 'rev-1', root }
}

function finishedResult(overrides: Partial<FinishCaptureResult> = {}): FinishCaptureResult {
  return {
    ok: true, audioBytes: 100, captureId: 'cap_1', dir: '/tmp/cap_1', durationMs: 65000,
    marks: [], transcript: [], provider: { id: 'p', name: 'Provider' }, summary: 'summary', brief: 'BRIEF',
    ...overrides,
  }
}

const sampleRecord: MarkRecord = {
  id: 'm_01_ab12', no: 1, type: 'pen', tMs: 100, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 },
  points: [{ x: 0, y: 0 }, { x: 0.1, y: 0.1 }], anchor: { text: '锚点' }, frame: 'mark-01.png',
}

async function loadModules() {
  vi.resetModules()
  const hostApi = await import('../src/client/host-api')
  const audio = await import('../src/client/audio')
  const docTarget = await import('../src/client/doc-target')
  const stateMod = await import('../src/client/state')
  const index = await import('../src/client/index')
  return { hostApi, audio, docTarget, stateMod, index }
}

async function mountClient(options: { locale?: boolean; slots?: boolean } = {}) {
  const modules = await loadModules()
  const { hostApi, index, stateMod } = modules
  const services: Record<string, unknown> = {}
  const localeDispose = vi.fn()
  const localeRegister = vi.fn(() => localeDispose)
  const localeBind = vi.fn(() => (key: string) => `T:${key}`)
  const locale = { register: localeRegister, bind: localeBind }
  const capturedSlots: CapturedSlot[] = []
  const slotsRegister = vi.fn((slotOptions: Record<string, unknown>, component: unknown) => {
    const dispose = vi.fn()
    capturedSlots.push({ name: String(slotOptions['name']), options: slotOptions, component, dispose })
    return dispose
  })
  const slotsInject = vi.fn((_key: string, callback: () => () => void) => callback())
  const slots = { inject: slotsInject, register: slotsRegister }
  if (options.locale !== false) services['locale'] = locale
  if (options.slots !== false) services['slots'] = slots
  const effects: EffectRecord[] = []
  const ctx = {
    get(key: string): unknown { return services[key] },
    effect(execute: () => (() => void) | void, label?: string): () => void {
      const dispose = execute() ?? (() => undefined)
      effects.push({ label, dispose })
      return dispose
    },
  } as Partial<Context> as Context
  const progressCallbacks: ((event: ProgressEvent) => void)[] = []
  const progressDispose = vi.fn()
  vi.mocked(hostApi.subscribeProgress).mockImplementation((callback) => {
    progressCallbacks.push(callback)
    return progressDispose
  })
  index.apply(ctx)
  const leftSlot = capturedSlots.find(slot => slot.name === 'conversation.input.left')
  if (leftSlot === undefined) throw new Error('composer slot was not registered')
  const inject = leftSlot.options['inject'] as () => { actions: RedlineActions }
  const actions = inject().actions
  return {
    ...modules, actions, ctx, services, locale, localeRegister, localeBind, localeDispose,
    slots, slotsInject, slotsRegister, capturedSlots, effects, progressCallbacks, progressDispose,
    state: stateMod.redlineStore,
  }
}

type Env = Awaited<ReturnType<typeof mountClient>>

function stubDefaults(env: Env): void {
  const { hostApi, audio, docTarget } = env
  vi.mocked(hostApi.checkScreenPermission).mockResolvedValue({ ok: true, granted: true })
  vi.mocked(audio.startMicCapture).mockResolvedValue(makeMic())
  vi.mocked(audio.encodeWav).mockReturnValue(new Uint8Array([1, 2]))
  vi.mocked(audio.splitWavChunks).mockReturnValue([new Uint8Array([1, 2])])
  vi.mocked(audio.toBase64).mockReturnValue('QUJD')
  vi.mocked(docTarget.findDocRegion).mockReturnValue(region())
  vi.mocked(hostApi.beginCapture).mockResolvedValue({ ok: true, captureId: 'cap_1', dir: '/tmp/cap_1', startedAtWallMs: 1000, startedAtMonoMs: 500 })
  vi.mocked(hostApi.uploadChunk).mockResolvedValue(undefined)
  vi.mocked(hostApi.finishCapture).mockResolvedValue(finishedResult())
  vi.mocked(hostApi.markCapture).mockResolvedValue(sampleRecord)
  vi.mocked(hostApi.undoMark).mockResolvedValue('m_01_ab12')
  vi.mocked(hostApi.markCaptureInjected).mockResolvedValue(undefined)
  vi.mocked(hostApi.cancelCapture).mockResolvedValue(undefined)
  vi.mocked(hostApi.retryCapture).mockResolvedValue(finishedResult())
}

function recordingState(partial: Partial<RedlineState> = {}): RedlineState {
  return { phase: 'recording', marks: [], captureId: 'cap_1', sessionId: 's1', lastSessionId: 's1', ...partial }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(100_000))
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('client entry and slot registration', () => {
  it('exports named entry points and fails loudly without required services', async () => {
    const modules = await loadModules()
    const makeCtx = (get: (key: string) => unknown): Context =>
      ({ get, effect: () => () => undefined, inject: () => undefined }) as Partial<Context> as Context
    expect(() => { modules.index.apply(makeCtx(() => undefined)) }).toThrow('required client service "locale" is missing')
    expect(() => { modules.index.apply(makeCtx(key => (key === 'locale' ? { register: vi.fn(), bind: vi.fn() } : undefined))) })
      .toThrow('required client service "slots" is missing')
    expect(modules.index.name).toBe('dsh-redline-client')
    expect(modules.index.inject).toEqual(['slots', 'locale'])
    expect(modules.index.MAX_CAPTURE_MS).toBe(600000)
  })

  it('registers locale dictionaries, four slots, the progress stream and returns disposers', async () => {
    const env = await mountClient()
    expect(env.localeRegister).toHaveBeenCalledWith('redline', expect.any(Object))
    expect(env.capturedSlots.map(slot => [slot.name, slot.options['id']])).toEqual([
      ['conversation.input.left', 'redline'],
      ['shell.overlay', 'redline.overlay'],
      ['settings.section', 'redline'],
      ['conversation.input.dock', 'redline.preview'],
    ])
    const previewOptions = env.capturedSlots.find(slot => slot.name === 'conversation.input.dock')!.options
    expect(previewOptions['order']).toBe(30)
    const settingsOptions = env.capturedSlots.find(slot => slot.name === 'settings.section')!.options
    expect(settingsOptions['label']).toBe('T:settings.nav')
    const previewInject = previewOptions['inject'] as (sessionId?: string) => { actions: RedlineActions; sessionId?: string }
    expect(previewInject('s9').sessionId).toBe('s9')
    expect(previewInject().sessionId).toBeUndefined()
    const overlayOptions = env.capturedSlots.find(slot => slot.name === 'shell.overlay')!.options
    const overlayInject = overlayOptions['inject'] as () => { actions: RedlineActions }
    expect(overlayInject().actions).toBe(env.actions)
    const buttonOptions = env.capturedSlots.find(slot => slot.name === 'conversation.input.left')!.options
    const buttonInject = buttonOptions['inject'] as () => { actions: RedlineActions }
    expect(buttonInject().actions).toBe(env.actions)
    expect(env.effects.map(effect => effect.label)).toEqual([
      'dsh-redline: dictionaries',
      'dsh-redline: composer button',
      'dsh-redline: recording capsule and annotation overlay',
      'dsh-redline: settings section',
      'dsh-redline: briefing preview dock',
      'dsh-redline: progress stream',
    ])
    for (const effect of env.effects) effect.dispose()
    expect(env.localeDispose).toHaveBeenCalledOnce()
    expect(env.capturedSlots.every(slot => slot.dispose.mock.calls.length === 1)).toBe(true)
    expect(env.progressDispose).toHaveBeenCalledOnce()
  })

  it('forwards Host progress events only for the finalizing capture and keeps step baselines', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const onProgress = env.progressCallbacks[0]!
    const event = (captureId: string, step: ProgressEvent['step'], done = 1, total = 2): ProgressEvent => ({ captureId, step, done, total })
    const progressOf = (): RedlineState['progress'] => env.state.getSnapshot().progress

    env.state.set({ phase: 'recording', marks: [], captureId: 'cap_1' })
    onProgress(event('cap_1', 'transcribe'))
    expect(progressOf()).toBeUndefined()

    env.state.set({ phase: 'finalizing', marks: [], captureId: 'cap_1' })
    onProgress(event('cap_other', 'transcribe'))
    expect(progressOf()).toBeUndefined()

    onProgress(event('cap_1', 'transcribe', 0, 2))
    expect(progressOf()).toEqual({ step: 'transcribe', done: 0, total: 2, startedAtMs: 100_000 })

    vi.setSystemTime(new Date(101_000))
    onProgress(event('cap_1', 'transcribe', 1, 2))
    expect(progressOf()).toEqual({ step: 'transcribe', done: 1, total: 2, startedAtMs: 100_000 })

    vi.setSystemTime(new Date(102_000))
    onProgress(event('cap_1', 'brief', 0, 1))
    expect(progressOf()).toEqual({ step: 'brief', done: 0, total: 1, startedAtMs: 102_000 })

    // Same step with no baseline fills in Date.now().
    env.state.set({
      phase: 'finalizing', marks: [], captureId: 'cap_1',
      progress: { step: 'brief', done: 0, total: 1 },
    })
    vi.setSystemTime(new Date(103_000))
    onProgress(event('cap_1', 'brief', 1, 1))
    expect(progressOf()).toEqual({ step: 'brief', done: 1, total: 1, startedAtMs: 103_000 })
  })
})

describe('start action', () => {
  it('guards busy/phase/session and starts a capture with document binding', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.start(undefined)
    expect(env.state.getSnapshot().message).toBe('T:noSession')

    env.state.set({ phase: 'recording', marks: [] })
    env.actions.start('s1')
    expect(vi.mocked(env.hostApi.checkScreenPermission)).not.toHaveBeenCalled()

    env.state.set({ phase: 'idle', marks: [] })
    // Keep the permission check pending to exercise the busy guard on re-entry.
    let releasePermission!: (value: { ok: true; granted: true }) => void
    vi.mocked(env.hostApi.checkScreenPermission).mockReturnValueOnce(new Promise(resolve => { releasePermission = resolve }))
    env.actions.start('s1')
    env.actions.start('s1')
    releasePermission({ ok: true, granted: true })
    await flush()

    const state = env.state.getSnapshot()
    expect(state.phase).toBe('recording')
    expect(state.captureId).toBe('cap_1')
    expect(state.sessionId).toBe('s1')
    expect(state.documentId).toBe('doc-1')
    expect(state.documentRevision).toBe('rev-1')
    expect(vi.mocked(env.hostApi.beginCapture)).toHaveBeenCalledWith({
      sessionId: 's1', documentId: 'doc-1', documentRevision: 'rev-1',
    })
    expect(vi.mocked(env.hostApi.beginCapture)).toHaveBeenCalledTimes(1)
    // maxTimer is armed; leaving through cancel clears it.
    env.actions.cancel()
    await flush()
    expect(env.state.getSnapshot().phase).toBe('idle')
  })

  it('starts without document bindings when no document is visible', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.docTarget.findDocRegion).mockReturnValue(null)
    env.actions.start('s1')
    await flush()
    expect(vi.mocked(env.hostApi.beginCapture)).toHaveBeenCalledWith({ sessionId: 's1' })
    expect(env.state.getSnapshot().documentId).toBeUndefined()
    env.actions.cancel()
    await flush()
  })

  it('fails closed when screen permission is denied with and without a reason', async () => {
    for (const reason of [undefined, '未授权']) {
      const env = await mountClient()
      stubDefaults(env)
      vi.mocked(env.hostApi.checkScreenPermission).mockResolvedValueOnce({ ok: true, granted: false, ...(reason === undefined ? {} : { reason }) })
      env.actions.start('s1')
      await flush()
      const state = env.state.getSnapshot()
      expect(state.phase).toBe('idle')
      expect(state.notice).toEqual({
        kind: 'screen',
        message: reason === undefined ? 'T:screenDenied' : `T:screenDenied: ${reason}`,
      })
      expect(state.message).toBe(state.notice?.message)
      expect(vi.mocked(env.audio.startMicCapture)).not.toHaveBeenCalled()
    }
  })

  it('requests screen permission from the notice and starts once granted', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.state.set({ phase: 'idle', marks: [] })
    env.actions.requestPermission()
    env.state.set({ phase: 'recording', marks: [], notice: { kind: 'screen', message: 'm' } })
    env.actions.requestPermission()
    env.state.set({ phase: 'idle', marks: [], notice: { kind: 'mic', message: 'm' } })
    env.actions.requestPermission()
    expect(vi.mocked(env.hostApi.requestScreenPermission)).not.toHaveBeenCalled()

    // A capture already checking permission keeps the action busy-guarded.
    const busyEnv = await mountClient()
    stubDefaults(busyEnv)
    let releasePermission!: (value: { ok: true; granted: true }) => void
    vi.mocked(busyEnv.hostApi.checkScreenPermission).mockReturnValueOnce(new Promise(resolve => { releasePermission = resolve }))
    busyEnv.state.set({ phase: 'idle', marks: [] })
    busyEnv.actions.start('s1')
    busyEnv.state.patch({ notice: { kind: 'screen', message: 'm' } })
    busyEnv.actions.requestPermission()
    expect(vi.mocked(busyEnv.hostApi.requestScreenPermission)).not.toHaveBeenCalled()
    releasePermission({ ok: true, granted: true })
    await flush()
    busyEnv.actions.cancel()
    await flush()

    env.state.set({ phase: 'idle', marks: [], notice: { kind: 'screen', message: 'm' }, lastSessionId: 's1' })
    vi.mocked(env.hostApi.requestScreenPermission).mockResolvedValueOnce({ ok: true, granted: true })
    env.actions.requestPermission()
    await flush(10)
    expect(env.state.getSnapshot().notice).toBeUndefined()
    expect(env.state.getSnapshot().phase).toBe('recording')
    expect(vi.mocked(env.hostApi.beginCapture)).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1' }))
    env.actions.cancel()
    await flush()
  })

  it('reports pending and failed screen permission requests', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const cases = [
      { value: { ok: true as const, granted: false, reason: '未授权' }, message: 'T:notice.screen.requested（未授权）' },
      { value: { ok: true as const, granted: false }, message: 'T:notice.screen.requested' },
    ]
    for (const entry of cases) {
      env.state.set({ phase: 'idle', marks: [], notice: { kind: 'screen', message: 'm' }, lastSessionId: 's1' })
      vi.mocked(env.hostApi.requestScreenPermission).mockResolvedValueOnce(entry.value)
      env.actions.requestPermission()
      await flush()
      expect(env.state.getSnapshot().notice).toEqual({ kind: 'screen', message: entry.message })
      expect(env.state.getSnapshot().message).toBe(entry.message)
    }
    env.state.set({ phase: 'idle', marks: [], notice: { kind: 'screen', message: 'm' }, lastSessionId: 's1' })
    vi.mocked(env.hostApi.requestScreenPermission).mockRejectedValueOnce(new Error('helper crashed'))
    env.actions.requestPermission()
    await flush()
    expect(env.state.getSnapshot().notice).toEqual({ kind: 'screen', message: 'T:startFailed: helper crashed' })
  })

  it('recognizes microphone permission failures by error name, message and non-Error values', async () => {
    const cases: { name: string; error: unknown; notice: boolean }[] = [
      { name: 'name match', error: Object.assign(new Error('raw'), { name: 'NotAllowedError' }), notice: true },
      { name: 'message match', error: new Error('permission denied by system'), notice: true },
      { name: 'generic error', error: new Error('device busy'), notice: false },
      { name: 'string permission', error: '用户拒绝访问', notice: true },
      { name: 'number', error: 42, notice: false },
    ]
    for (const entry of cases) {
      const env = await mountClient()
      stubDefaults(env)
      vi.mocked(env.audio.startMicCapture).mockRejectedValueOnce(entry.error)
      env.actions.start('s1')
      await flush()
      const state = env.state.getSnapshot()
      expect(state.phase).toBe('idle')
      expect(state.notice === undefined).toBe(!entry.notice)
      if (entry.notice) expect(state.notice?.kind).toBe('mic')
      expect(state.message).toContain('T:micDenied')
    }
  })

  it('handles failures before and after the microphone starts', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.hostApi.checkScreenPermission).mockRejectedValueOnce(new Error('屏幕录制服务异常'))
    env.actions.start('s1')
    await flush()
    expect(env.state.getSnapshot().phase).toBe('idle')
    expect(env.state.getSnapshot().notice?.kind).toBe('screen')
    expect(env.state.getSnapshot().message).toContain('T:startFailed: 屏幕录制服务异常')

    const env2 = await mountClient()
    stubDefaults(env2)
    const mic = makeMic()
    vi.mocked(env2.audio.startMicCapture).mockResolvedValueOnce(mic)
    vi.mocked(env2.hostApi.beginCapture).mockRejectedValueOnce(new Error('begin failed'))
    env2.actions.start('s1')
    await flush()
    expect(mic.dispose).toHaveBeenCalledOnce()
    expect(env2.state.getSnapshot().phase).toBe('idle')
    expect(env2.state.getSnapshot().notice).toBeUndefined()
    expect(env2.state.getSnapshot().message).toBe('T:startFailed: begin failed')
  })

  it('auto-stops at the ten-minute limit', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const pendingFinish = new Promise<FinishCaptureResult>(() => undefined)
    vi.mocked(env.hostApi.finishCapture).mockReturnValueOnce(pendingFinish)
    env.actions.start('s1')
    await flush()
    expect(env.state.getSnapshot().phase).toBe('recording')
    vi.advanceTimersByTime(600000)
    await flush()
    expect(env.state.getSnapshot().message).toContain('T:maxDuration')
    expect(env.state.getSnapshot().phase).toBe('finalizing')
  })
})

describe('stop, cancel and interruption actions', () => {
  it('stops recording, uploads chunks, finalizes and injects the quote', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.audio.splitWavChunks).mockReturnValue([new Uint8Array([1]), new Uint8Array([2])])
    const mic = makeMic()
    vi.mocked(env.audio.startMicCapture).mockResolvedValue(mic)
    env.actions.start('s1')
    await flush()
    env.services['sessions'] = { scope: vi.fn(() => ({})) }
    const insertQuote = vi.fn(() => true)
    const input = { insertQuote, state: { getSnapshot: () => ({ draft: '' }) } }
    env.services['conversation'] = { input: { for: vi.fn(() => input) } }

    env.actions.stop()
    await flush(12)
    expect(mic.stop).toHaveBeenCalledOnce()
    expect(vi.mocked(env.hostApi.uploadChunk)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(env.hostApi.uploadChunk)).toHaveBeenNthCalledWith(1, 'cap_1', 0, 'QUJD')
    expect(vi.mocked(env.hostApi.finishCapture)).toHaveBeenCalledWith('cap_1', 2)
    expect(insertQuote).toHaveBeenCalledWith('BRIEF')
    expect(vi.mocked(env.hostApi.markCaptureInjected)).toHaveBeenCalledWith('cap_1')
    expect(env.state.getSnapshot().phase).toBe('idle')
    expect(env.state.getSnapshot().message).toContain('T:ready')
    expect(env.state.getSnapshot().previewBrief).toBe('BRIEF')
    expect(env.state.getSnapshot().lastCapture).toBeUndefined()
  })

  it('ignores stop unless recording with a capture id', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.stop()
    expect(env.state.getSnapshot().phase).toBe('idle')
    env.state.set(recordingState({ captureId: undefined }))
    env.actions.stop()
    expect(env.state.getSnapshot().phase).toBe('recording')
  })

  it('stops without a live microphone, uploads nothing and still finalizes', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.audio.splitWavChunks).mockReturnValue([])
    env.state.set(recordingState())
    env.actions.stop()
    await flush(10)
    expect(vi.mocked(env.hostApi.uploadChunk)).not.toHaveBeenCalled()
    expect(vi.mocked(env.hostApi.finishCapture)).toHaveBeenCalledWith('cap_1', 0)
    expect(env.state.getSnapshot().phase).toBe('idle')
  })

  it('reports a microphone stop failure and resets to idle', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const mic = makeMic(async () => { throw new Error('mic broken') })
    vi.mocked(env.audio.startMicCapture).mockResolvedValueOnce(mic)
    env.actions.start('s1')
    await flush()
    env.actions.stop()
    await flush()
    expect(env.state.getSnapshot().phase).toBe('idle')
    expect(env.state.getSnapshot().message).toBe('T:finalizeFailed: mic broken')
  })

  it('keeps failed uploads retryable and marks incomplete uploads', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.hostApi.uploadChunk).mockRejectedValueOnce('disk full')
    env.actions.start('s1')
    await flush()
    env.actions.stop()
    await flush(10)
    const state = env.state.getSnapshot()
    expect(state.phase).toBe('idle')
    expect(state.lastFailed).toMatchObject({
      captureId: 'cap_1', sessionId: 's1', message: 'T:finalizeFailed: disk full', uploadIncomplete: true,
    })
    expect(state.message).toBe('T:finalizeFailed: disk full')
  })

  it('marks finish failures without uploadIncomplete when uploads completed and reports timeouts', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.hostApi.finishCapture).mockRejectedValueOnce(new Error('timed out waiting'))
    env.state.set(recordingState({ sessionId: undefined }))
    env.actions.stop()
    await flush(10)
    const failed = env.state.getSnapshot().lastFailed
    expect(failed).toMatchObject({ captureId: 'cap_1', message: 'T:finalizeTimeout: timed out waiting' })
    expect(failed?.uploadIncomplete).toBeUndefined()
    expect(failed?.sessionId).toBeUndefined()
  })

  it('cancels recording, deletes the pack and reports cancel failures', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.cancel()
    expect(env.state.getSnapshot().phase).toBe('idle')

    const mic = makeMic()
    vi.mocked(env.audio.startMicCapture).mockResolvedValueOnce(mic)
    env.actions.start('s1')
    await flush()
    env.actions.cancel()
    await flush()
    expect(mic.dispose).toHaveBeenCalledOnce()
    expect(vi.mocked(env.hostApi.cancelCapture)).toHaveBeenCalledWith('cap_1')
    expect(env.state.getSnapshot().phase).toBe('idle')
    expect(env.state.getSnapshot().message).toBe('T:cancelled')

    const rejectEnv = await mountClient()
    stubDefaults(rejectEnv)
    vi.mocked(rejectEnv.hostApi.cancelCapture).mockRejectedValueOnce('delete failed')
    rejectEnv.state.set(recordingState({ captureId: 'cap_1' }))
    rejectEnv.actions.cancel()
    await flush()
    expect(rejectEnv.state.getSnapshot().phase).toBe('idle')
    expect(rejectEnv.state.getSnapshot().message).toBe('delete failed')
  })

  it('interrupts recording, saves or discards the pending capture', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.contextInterrupted('never')
    expect(env.state.getSnapshot().phase).toBe('idle')

    const mic = makeMic()
    vi.mocked(env.audio.startMicCapture).mockResolvedValueOnce(mic)
    env.actions.start('s1')
    await flush()
    env.actions.contextInterrupted('会话已切换')
    await flush()
    expect(env.state.getSnapshot().phase).toBe('interrupted')
    expect(env.state.getSnapshot().interruptReason).toBe('会话已切换')

    env.actions.saveInterrupted()
    await flush(12)
    expect(vi.mocked(env.hostApi.finishCapture)).toHaveBeenCalledWith('cap_1', 1)
    expect(env.state.getSnapshot().phase).toBe('idle')

    // Discard path with a successful cancel.
    vi.mocked(env.audio.startMicCapture).mockResolvedValueOnce(makeMic())
    env.actions.start('s1')
    await flush()
    env.actions.contextInterrupted('文档已切换')
    await flush()
    env.actions.discardInterrupted()
    await flush()
    expect(vi.mocked(env.hostApi.cancelCapture)).toHaveBeenCalledWith('cap_1')
    expect(env.state.getSnapshot().phase).toBe('idle')
    expect(env.state.getSnapshot().interruptReason).toBeUndefined()
    expect(env.state.getSnapshot().message).toBe('T:cancelled')
  })

  it('handles stop-mic failures during interruption and discard failures and empty interrupts', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const mic = makeMic(async () => { throw new Error('stop failed') })
    vi.mocked(env.audio.startMicCapture).mockResolvedValueOnce(mic)
    env.actions.start('s1')
    await flush()
    env.actions.contextInterrupted('会话已切换')
    await flush()
    expect(env.state.getSnapshot().phase).toBe('interrupted')

    vi.mocked(env.hostApi.cancelCapture).mockRejectedValueOnce(new Error('remove failed'))
    env.actions.discardInterrupted()
    await flush()
    expect(env.state.getSnapshot().phase).toBe('idle')
    expect(env.state.getSnapshot().message).toBe('remove failed')

    // Interrupted state without a pending capture just returns to idle.
    env.state.set({ phase: 'interrupted', marks: [], interruptReason: 'x' })
    env.actions.discardInterrupted()
    expect(env.state.getSnapshot()).toMatchObject({ phase: 'idle', interruptReason: undefined })

    // Guard checks for other phases.
    env.state.set({ phase: 'interrupted', marks: [] })
    env.actions.saveInterrupted()
    env.actions.discardInterrupted()
    expect(env.state.getSnapshot().phase).toBe('idle')

    env.state.set({ phase: 'idle', marks: [] })
    env.actions.discardInterrupted()
    expect(env.state.getSnapshot().phase).toBe('idle')
  })
})

function finishedCapture(overrides: Partial<FinishedCapture> = {}): FinishedCapture {
  return {
    captureId: 'cap_1', dir: '/d', durationMs: 65000, marks: [], transcript: [],
    provider: { id: 'p', name: 'Provider' }, brief: 'BRIEF', ...overrides,
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('message timer and injectQuote', () => {
  it('expires messages after the TTL, clears prior timers and keeps newer messages', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.start(undefined)
    expect(env.state.getSnapshot().message).toBe('T:noSession')
    vi.advanceTimersByTime(4000)
    expect(env.state.getSnapshot().message).toBeUndefined()

    // A second report clears the previous pending timer.
    env.actions.start(undefined)
    env.actions.start(undefined)
    vi.advanceTimersByTime(4000)
    expect(env.state.getSnapshot().message).toBeUndefined()

    // A different message set before expiry is preserved.
    env.actions.start(undefined)
    env.state.set(recordingState())
    env.actions.cancel()
    await flush()
    expect(env.state.getSnapshot().message).toBe('T:cancelled')
    vi.advanceTimersByTime(4000)
    expect(env.state.getSnapshot().message).toBe('T:cancelled')
  })

  it('handles missing services, draft idempotency, insert failures and inject status', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const capture = finishedCapture()
    expect(env.actions.injectQuote(capture, 's1')).toBe(false)
    expect(env.state.getSnapshot().message).toBe('T:injectFailed')

    const scope = vi.fn(() => ({}))
    env.services['sessions'] = { scope }
    expect(env.actions.injectQuote(capture, 's1')).toBe(false)
    env.services['conversation'] = { input: { for: vi.fn() } }
    expect(env.actions.injectQuote(capture, undefined)).toBe(false)
    expect(scope).not.toHaveBeenCalled()

    const scopeObj = {}
    const scoped = vi.fn(() => scopeObj)
    env.services['sessions'] = { scope: scoped }
    const insertQuote = vi.fn(() => true)
    let input: {
      insertQuote: () => boolean
      state?: { getSnapshot?: () => { draft?: unknown } }
    } = { insertQuote, state: { getSnapshot: () => ({ draft: '' }) } }
    const inputFor = vi.fn(() => input)
    env.services['conversation'] = { input: { for: inputFor } }
    expect(env.actions.injectQuote(capture, 's1')).toBe(true)
    expect(scoped).toHaveBeenCalledWith('s1')
    expect(inputFor).toHaveBeenCalledWith(scopeObj)
    expect(insertQuote).toHaveBeenCalledWith('BRIEF')
    expect(vi.mocked(env.hostApi.markCaptureInjected)).toHaveBeenCalledWith('cap_1')
    expect(env.state.getSnapshot().message).toBe('T:injected · cap_1')

    // Draft already carrying the capture id skips insertQuote.
    insertQuote.mockClear()
    vi.mocked(env.hostApi.markCaptureInjected).mockClear()
    input = { insertQuote, state: { getSnapshot: () => ({ draft: 'quote cap_1' }) } }
    expect(env.actions.injectQuote(capture, 's1')).toBe(true)
    expect(insertQuote).not.toHaveBeenCalled()
    expect(vi.mocked(env.hostApi.markCaptureInjected)).toHaveBeenCalledWith('cap_1')

    // Missing state or getSnapshot calls insertQuote; non-string drafts do too.
    insertQuote.mockClear()
    input = { insertQuote }
    env.actions.injectQuote(capture, 's1')
    expect(insertQuote).toHaveBeenCalledTimes(1)
    input = { insertQuote, state: {} }
    env.actions.injectQuote(capture, 's1')
    expect(insertQuote).toHaveBeenCalledTimes(2)
    input = { insertQuote, state: { getSnapshot: () => ({ draft: 42 }) } }
    env.actions.injectQuote(capture, 's1')
    expect(insertQuote).toHaveBeenCalledTimes(3)

    // insertQuote returning false reports failure without marking injected.
    vi.mocked(env.hostApi.markCaptureInjected).mockClear()
    input = { insertQuote: vi.fn(() => false), state: { getSnapshot: () => ({ draft: '' }) } }
    expect(env.actions.injectQuote(capture, 's1')).toBe(false)
    expect(vi.mocked(env.hostApi.markCaptureInjected)).not.toHaveBeenCalled()

    // Throwing insertQuote is caught as an inject failure (Error and raw values).
    input = { insertQuote: vi.fn(() => { throw new Error('boom') }) }
    expect(env.actions.injectQuote(capture, 's1')).toBe(false)
    input = { insertQuote: vi.fn(() => { throw 'raw-failure' }) }
    expect(env.actions.injectQuote(capture, 's1')).toBe(false)

    // A rejected injected-status update is swallowed.
    vi.mocked(env.hostApi.markCaptureInjected).mockRejectedValueOnce(new Error('status failed'))
    input = { insertQuote, state: { getSnapshot: () => ({ draft: '' }) } }
    expect(env.actions.injectQuote(capture, 's1')).toBe(true)
    await flush()
  })

  it('closes the preview and dismisses notices without touching other state', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.state.set({ phase: 'idle', marks: [], previewBrief: 'B', notice: { kind: 'mic', message: 'm' }, message: 'keep' })
    env.actions.closePreview()
    expect(env.state.getSnapshot()).toMatchObject({ previewBrief: undefined, notice: { kind: 'mic', message: 'm' }, message: 'keep' })
    env.actions.dismissNotice()
    expect(env.state.getSnapshot()).toMatchObject({ notice: undefined, message: 'keep' })
  })
})

describe('finish delivery mapping and retry/discard actions', () => {
  it('keeps the finished capture when injection fails and maps optional mark fields', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const fullMark: MarkRecord = {
      id: 'm_01_ab12', no: 1, type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 },
      points: [{ x: 0, y: 0 }], anchor: { text: '锚点' }, frame: 'mark-01.png', frameError: '缺帧',
    }
    const minimalMark: MarkRecord = {
      id: 'm_02_cd34', no: 2, type: 'region', tMs: 20, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 },
    }
    vi.mocked(env.hostApi.finishCapture).mockResolvedValueOnce(finishedResult({
      marks: [fullMark, minimalMark],
      transcript: [{ index: 0, startMs: 0, endMs: 15000, text: '口述' }],
    }))
    env.state.set(recordingState())
    env.actions.stop()
    await flush(10)
    const state = env.state.getSnapshot()
    expect(state.message).toBe('T:injectFailed')
    expect(state.lastCapture?.marks).toEqual([
      {
        id: 'm_01_ab12', no: 1, type: 'pen', tMs: 10, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 },
        points: [{ x: 0, y: 0 }], anchor: { text: '锚点' }, frame: 'mark-01.png', frameError: '缺帧',
      },
      { id: 'm_02_cd34', no: 2, type: 'region', tMs: 20, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } },
    ])
    expect(state.lastCapture?.transcript).toEqual([{ index: 0, startMs: 0, endMs: 15000, text: '口述' }])
    expect(state.previewBrief).toBe('BRIEF')
  })

  it('retries a failed capture through the Host and reports retry errors', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.retry()
    expect(vi.mocked(env.hostApi.retryCapture)).not.toHaveBeenCalled()

    const sessions = { scope: vi.fn(() => ({})) }
    const insertQuote = vi.fn(() => true)
    env.services['sessions'] = sessions
    env.services['conversation'] = { input: { for: vi.fn(() => ({ insertQuote, state: { getSnapshot: () => ({ draft: '' }) } })) } }
    env.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_r', sessionId: 's1', message: 'old' } })
    env.actions.retry()
    await flush(10)
    expect(vi.mocked(env.hostApi.retryCapture)).toHaveBeenCalledWith('cap_r')
    expect(insertQuote).toHaveBeenCalledWith('BRIEF')
    expect(env.state.getSnapshot().message).toContain('T:ready')

    // Without a session binding, delivery keeps the capture and reports inject failure.
    const noSession = await mountClient()
    stubDefaults(noSession)
    vi.mocked(noSession.hostApi.retryCapture).mockResolvedValueOnce(finishedResult({ captureId: 'cap_ns' }))
    noSession.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_ns', message: 'old' } })
    noSession.actions.retry()
    await flush(10)
    expect(noSession.state.getSnapshot().lastCapture?.captureId).toBe('cap_ns')
    expect(noSession.state.getSnapshot().message).toBe('T:injectFailed')

    // Host retry errors update the failed card, including timeout wording.
    const failing = await mountClient()
    stubDefaults(failing)
    vi.mocked(failing.hostApi.retryCapture).mockRejectedValueOnce(new Error('request timed out'))
    failing.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_r', sessionId: 's1', message: 'old' } })
    failing.actions.retry()
    await flush(10)
    expect(failing.state.getSnapshot().lastFailed).toMatchObject({ captureId: 'cap_r', message: 'T:finalizeTimeout: request timed out' })
    expect(failing.state.getSnapshot().phase).toBe('idle')
  })

  it('re-uploads kept samples for incomplete uploads and ENOENT audio failures', async () => {
    for (const mode of ['incomplete', 'enoent'] as const) {
      const env = await mountClient()
      stubDefaults(env)
      vi.mocked(env.hostApi.uploadChunk).mockClear()
      vi.mocked(env.hostApi.finishCapture).mockClear()
      vi.mocked(env.hostApi.uploadChunk).mockRejectedValueOnce(new Error('upload broke'))
      env.state.set(recordingState())
      env.actions.stop()
      await flush(10)
      expect(env.state.getSnapshot().lastFailed?.uploadIncomplete).toBe(true)

      const insertQuote = vi.fn(() => true)
      env.services['sessions'] = { scope: vi.fn(() => ({})) }
      env.services['conversation'] = { input: { for: vi.fn(() => ({ insertQuote, state: { getSnapshot: () => ({ draft: '' }) } })) } }
      if (mode === 'incomplete') {
        env.actions.retry()
      } else {
        env.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_1', sessionId: 's1', message: 'old' } })
        vi.mocked(env.hostApi.retryCapture).mockRejectedValueOnce(new Error("ENOENT: no such file, open '/tmp/cap_1/audio.wav'"))
        env.actions.retry()
      }
      await flush(12)
      expect(vi.mocked(env.hostApi.uploadChunk)).toHaveBeenCalledTimes(2)
      expect(vi.mocked(env.hostApi.finishCapture)).toHaveBeenCalled()
      expect(env.state.getSnapshot().phase).toBe('idle')
      expect(insertQuote).toHaveBeenCalledWith('BRIEF')
    }
  })

  it('falls back to the retry route when kept samples do not match and reports unrelated retry failures', async () => {
    const env = await mountClient()
    stubDefaults(env)
    vi.mocked(env.hostApi.uploadChunk).mockRejectedValueOnce(new Error('upload broke'))
    env.state.set(recordingState())
    env.actions.stop()
    await flush(10)
    // Samples belong to cap_1, but the failed capture is cap_other with uploadIncomplete true.
    env.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_other', message: 'old', uploadIncomplete: true } })
    env.actions.retry()
    await flush(10)
    expect(vi.mocked(env.hostApi.retryCapture)).toHaveBeenCalledWith('cap_other')

    // ENOENT unrelated to audio.wav is reported as a failure instead of re-uploading.
    env.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_1', sessionId: 's1', message: 'old' } })
    vi.mocked(env.hostApi.retryCapture).mockRejectedValueOnce(new Error('ENOENT: missing other file'))
    env.actions.retry()
    await flush(10)
    expect(env.state.getSnapshot().lastFailed).toMatchObject({ captureId: 'cap_1', message: 'T:finalizeFailed: ENOENT: missing other file' })
    expect(vi.mocked(env.hostApi.uploadChunk)).toHaveBeenCalledTimes(1)
  })

  it('discards failed captures and reports discard failures', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.actions.discard()
    expect(vi.mocked(env.hostApi.cancelCapture)).not.toHaveBeenCalled()

    env.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_f', message: 'm' } })
    env.actions.discard()
    await flush()
    expect(vi.mocked(env.hostApi.cancelCapture)).toHaveBeenCalledWith('cap_f')
    expect(env.state.getSnapshot()).toMatchObject({ phase: 'idle', lastFailed: undefined, marks: [] })
    expect(env.state.getSnapshot().message).toBe('T:cancelled')

    vi.mocked(env.hostApi.cancelCapture).mockRejectedValueOnce(new Error('delete failed'))
    env.state.set({ phase: 'idle', marks: [], lastFailed: { captureId: 'cap_f', message: 'm' } })
    env.actions.discard()
    await flush()
    expect(env.state.getSnapshot().message).toBe('delete failed')
    expect(env.state.getSnapshot().lastFailed?.captureId).toBe('cap_f')
  })
})

describe('mark actions', () => {
  function markInput(overrides: Partial<MarkInput> = {}): MarkInput {
    return {
      type: 'pen', tMs: 100, bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }],
      ...overrides,
    }
  }

  it('adds optimistic marks, replaces them with Host records and keeps other marks intact', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.state.set(recordingState({ marks: [] }))
    const first = deferred<MarkRecord>()
    const second = deferred<MarkRecord>()
    vi.mocked(env.hostApi.markCapture).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    env.actions.addMark(markInput())
    env.actions.addMark(markInput({ type: 'arrow' }))
    let marks = env.state.getSnapshot().marks
    expect(marks).toHaveLength(2)
    expect(marks[0]).toMatchObject({ id: 'local-1', no: 1, type: 'pen' })
    expect(marks[1]).toMatchObject({ id: 'local-2', no: 2, type: 'arrow' })
    expect(vi.mocked(env.hostApi.markCapture)).toHaveBeenCalledWith('cap_1', markInput())

    first.resolve({
      id: 'm_01_ab12', no: 1, type: 'pen', tMs: 100, bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }], anchor: { text: '锚点' }, frame: 'mark-01.png',
    })
    await flush()
    marks = env.state.getSnapshot().marks
    expect(marks[0]).toEqual({
      id: 'm_01_ab12', no: 1, type: 'pen', tMs: 100, bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }], anchor: { text: '锚点' }, frame: 'mark-01.png',
    })
    expect(marks[1]!.id).toBe('local-2')

    second.resolve({ id: 'm_02_cd34', no: 2, type: 'arrow', tMs: 200, bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } })
    await flush()
    expect(env.state.getSnapshot().marks[1]).toEqual({
      id: 'm_02_cd34', no: 2, type: 'arrow', tMs: 200, bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    })
  })

  it('surfaces frame failures as notices or messages and removes failed marks', async () => {
    const env = await mountClient()
    stubDefaults(env)
    const cases: { frameError: string; notice: boolean; message?: string }[] = [
      { frameError: 'permission denied', notice: true },
      { frameError: '录制失败', notice: true },
      { frameError: '抓帧超时', notice: false, message: 'T:frameMissing: 抓帧超时' },
    ]
    for (const entry of cases) {
      env.state.set(recordingState({ marks: [] }))
      env.state.patch({ notice: undefined, message: undefined })
      vi.mocked(env.hostApi.markCapture).mockResolvedValueOnce({
        id: 'm_01_ab12', no: 1, type: 'pen', tMs: 1, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, frameError: entry.frameError,
      })
      env.actions.addMark(markInput())
      await flush()
      const state = env.state.getSnapshot()
      if (entry.notice) {
        expect(state.notice).toEqual({ kind: 'screen', message: entry.frameError })
        expect(state.message).toBeUndefined()
      } else {
        expect(state.notice).toBeUndefined()
        expect(state.message).toBe(entry.message)
      }
    }

    env.state.set(recordingState({ marks: [] }))
    env.state.patch({ notice: undefined, message: undefined })
    vi.mocked(env.hostApi.markCapture).mockRejectedValueOnce(new Error('save failed'))
    env.actions.addMark(markInput())
    await flush()
    expect(env.state.getSnapshot().marks).toEqual([])
    expect(env.state.getSnapshot().message).toBe('T:markFailed: save failed')

    vi.mocked(env.hostApi.markCapture).mockRejectedValueOnce('raw fail')
    env.actions.addMark(markInput())
    await flush()
    expect(env.state.getSnapshot().marks).toEqual([])
    expect(env.state.getSnapshot().message).toBe('T:markFailed: raw fail')
  })

  it('ignores marks and undo outside recording and handles undo failures', async () => {
    const env = await mountClient()
    stubDefaults(env)
    env.state.set({ phase: 'idle', marks: [] })
    env.actions.addMark(markInput())
    env.actions.undo()
    expect(vi.mocked(env.hostApi.markCapture)).not.toHaveBeenCalled()
    expect(vi.mocked(env.hostApi.undoMark)).not.toHaveBeenCalled()

    env.state.set(recordingState({ captureId: undefined, marks: [] }))
    env.actions.addMark(markInput())
    env.state.set(recordingState({ marks: [] }))
    env.actions.undo()
    expect(vi.mocked(env.hostApi.undoMark)).not.toHaveBeenCalled()

    const marks = [
      { id: 'm_01_ab12', no: 1, type: 'pen' as const, tMs: 10, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } },
      { id: 'm_02_cd34', no: 2, type: 'arrow' as const, tMs: 20, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } },
    ]
    env.state.set(recordingState({ marks }))
    env.actions.undo()
    expect(env.state.getSnapshot().marks).toHaveLength(1)
    expect(vi.mocked(env.hostApi.undoMark)).toHaveBeenCalledWith('cap_1')
    await flush()

    vi.mocked(env.hostApi.undoMark).mockRejectedValueOnce(new Error('undo failed'))
    env.state.set(recordingState({ marks }))
    env.actions.undo()
    await flush()
    expect(env.state.getSnapshot().message).toBe('T:markFailed: undo failed')

    vi.mocked(env.hostApi.undoMark).mockRejectedValueOnce('raw undo')
    env.state.set(recordingState({ marks }))
    env.actions.undo()
    await flush()
    expect(env.state.getSnapshot().message).toBe('T:markFailed: raw undo')
  })
})
