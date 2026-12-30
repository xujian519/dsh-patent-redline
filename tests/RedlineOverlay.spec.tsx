// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/client/doc-target', () => ({
  findDocRegion: vi.fn(),
  anchorAtPoint: vi.fn(),
}))

import { anchorAtPoint, findDocRegion, type DocRegion } from '../src/client/doc-target'
import { RedlineOverlay, clock, pointsBox, progressStepIndex } from '../src/client/RedlineOverlay'
import { redlineStore, type RedlineState, type UIMark } from '../src/client/state'
import { makeActions, makeT } from './client-helpers'

const findMock = vi.mocked(findDocRegion)
const anchorMock = vi.mocked(anchorAtPoint)

type T = ((key: string) => string) | undefined

function stateWith(partial: Partial<RedlineState>): RedlineState {
  return { phase: 'idle', marks: [], ...partial }
}

function newRoot(): HTMLDivElement {
  const root = document.createElement('div')
  Object.defineProperty(root, 'scrollLeft', { value: 0, writable: true, configurable: true })
  Object.defineProperty(root, 'scrollTop', { value: 0, writable: true, configurable: true })
  document.body.appendChild(root)
  return root
}

function makeRegion(root: HTMLElement, overrides: Partial<DocRegion> = {}): DocRegion {
  return {
    left: 100, top: 50, width: 400, height: 300,
    documentId: 'doc-1', documentRevision: 'rev-1', root,
    ...overrides,
  }
}

function renderOverlay(t: T, state: RedlineState, actions = makeActions()) {
  redlineStore.set(state)
  const props = t === undefined ? { actions } : { actions, t }
  const utils = render(<RedlineOverlay {...props} />)
  return { actions, ...utils }
}

function pointer(target: Element, type: string, options: { clientX?: number; clientY?: number; pointerId?: number } = {}): void {
  const event = new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: options.clientX ?? 0, clientY: options.clientY ?? 0,
  })
  Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 })
  fireEvent(target, event)
}

const anchorMark: UIMark = {
  id: 'm1', no: 1, type: 'pen', tMs: 5000,
  bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
  points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 }],
  anchor: { text: '所述滑套' }, frame: 'mark-01.png',
}

beforeEach(() => {
  redlineStore.set({ phase: 'idle', marks: [] })
  findMock.mockReset()
  findMock.mockReturnValue(null)
  anchorMock.mockReset()
  anchorMock.mockReturnValue({})
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete document.documentElement.dataset['theme']
  document.body.innerHTML = ''
  redlineStore.set({ phase: 'idle', marks: [] })
})

describe('overlay helpers', () => {
  it('formats clock values and point boxes', () => {
    expect(clock(0)).toBe('0:00')
    expect(clock(65000)).toBe('1:05')
    expect(clock(-1000)).toBe('0:00')
    expect(pointsBox([{ x: 1, y: 1 }, { x: 0, y: 0 }])).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(pointsBox([])).toEqual({ x: 1, y: 1, w: 0, h: 0 })
  })

  it('derives the active progress step from Host progress or the transcribing status line', () => {
    expect(progressStepIndex(undefined, undefined, '分段转写与生成简报…')).toBe(0)
    expect(progressStepIndex(undefined, '其他状态', '分段转写与生成简报…')).toBe(0)
    expect(progressStepIndex(undefined, '分段转写与生成简报…', '分段转写与生成简报…')).toBe(1)
    expect(progressStepIndex({ step: 'transcribe', done: 1, total: 2 }, undefined, 'x')).toBe(1)
    expect(progressStepIndex({ step: 'brief', done: 0, total: 1 }, undefined, 'x')).toBe(2)
  })
})

describe('idle toasts, failure card and requesting capsule', () => {
  it('shows the idle message with and without the inject button', () => {
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const actions = makeActions()
      const capture = {
        captureId: 'cap_1', dir: '/d', durationMs: 1000, marks: [], transcript: [],
        provider: { id: 'p', name: 'P' }, brief: 'brief',
      }
      renderOverlay(t, stateWith({ message: '已就绪', sessionId: 's1', lastCapture: capture }), actions)
      expect(screen.getByText('已就绪')).toBeTruthy()
      const button = screen.getByRole('button', { name: t === undefined ? '注入引用' : 'tr:inject' })
      fireEvent.click(button)
      expect(actions.injectQuote).toHaveBeenCalledWith(capture, 's1')

      cleanup()
      renderOverlay(t, stateWith({ message: '只有消息' }), makeActions())
      expect(screen.getByText('只有消息')).toBeTruthy()
      expect(screen.queryByRole('button', { name: t === undefined ? '注入引用' : 'tr:inject' })).toBeNull()
    }
  })

  it('shows the failure card instead of the toast and wires discard/retry', () => {
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const actions = makeActions()
      renderOverlay(t, stateWith({
        message: '失败消息',
        lastFailed: { captureId: 'cap_f', sessionId: 's1', message: '失败原因', uploadIncomplete: true },
      }), actions)
      expect(screen.queryByText('失败消息')).toBeNull()
      expect(screen.getByText('失败原因')).toBeTruthy()
      expect(screen.getByText(t === undefined ? '标记与音频保留在临时目录，重试不会丢失；丢弃将删除该捕获包。' : 'tr:failed.note')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '丢弃' : 'tr:common.discard' }))
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '重试' : 'tr:common.retry' }))
      expect(actions.discard).toHaveBeenCalledOnce()
      expect(actions.retry).toHaveBeenCalledOnce()
    }
  })

  it('renders the requesting capsule with fallback and translated cancel', () => {
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const actions = makeActions()
      renderOverlay(t, stateWith({ phase: 'requesting', statusLine: '正在请求麦克风权限…' }), actions)
      expect(screen.getByText(t === undefined ? '正在请求麦克风权限…' : 'tr:requesting')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '取消' : 'tr:cancel' }))
      expect(actions.cancel).toHaveBeenCalledOnce()
    }
  })
})

describe('recording capsule and cancel dialog', () => {
  it('shows recording state, stop and cancel controls, and the cancel confirmation dialog', () => {
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const actions = makeActions()
      renderOverlay(t, stateWith({
        phase: 'recording', captureId: 'cap_1', startedAtMs: Date.now() - 1000,
        sessionId: 's1', marks: [anchorMark],
      }), actions)
      expect(screen.getByText(t === undefined ? '录音中' : 'tr:recording')).toBeTruthy()
      expect(screen.getByText('cap_1')).toBeTruthy()
      expect(screen.getByText(t === undefined ? '标记 1 处' : 'tr:tray.header'.replace('{n}', '1'))).not.toBeNull()
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '停止并生成' : 'tr:stop' }))
      expect(actions.stop).toHaveBeenCalledOnce()

      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '取消' : 'tr:cancel' }))
      const dialog = screen.getByRole('dialog')
      expect(dialog.textContent).toContain(t === undefined ? '取消本次红线捕获？' : 'tr:cancelModal.title')
      expect(dialog.textContent).toContain(t === undefined ? '按 Esc 丢弃并取消，按 Enter 继续录制。' : 'tr:cancelModal.body')
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '继续录制' : 'tr:cancelModal.keep' }))
      expect(screen.queryByRole('dialog')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '取消' : 'tr:cancel' }))
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '丢弃并取消' : 'tr:cancelModal.discard' }))
      expect(actions.cancel).toHaveBeenCalledOnce()
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  })

  it('tolerates missing starts and capture ids while recording', () => {
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const actions = makeActions()
      renderOverlay(t, stateWith({ phase: 'recording', marks: [] }), actions)
      expect(screen.getByText(t === undefined ? '录音中' : 'tr:recording')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '停止并生成' : 'tr:stop' }))
      expect(actions.stop).toHaveBeenCalledOnce()
    }
  })

  it('handles Escape/Enter confirm flows and ignores keys outside recording or the dialog', () => {
    const actions = makeActions()
    renderOverlay(undefined, stateWith({ phase: 'recording', captureId: 'cap_1', startedAtMs: Date.now(), marks: [] }), actions)

    // Escape in recording opens the dialog.
    const first = fireEvent.keyDown(window, { key: 'Escape' })
    expect(first).toBe(false)
    expect(screen.getByRole('dialog')).toBeTruthy()
    // Other keys inside the dialog do nothing.
    const other = fireEvent.keyDown(window, { key: 'a' })
    expect(other).toBe(true)
    expect(screen.getByRole('dialog')).toBeTruthy()
    // Enter closes the dialog without cancelling.
    const enter = fireEvent.keyDown(window, { key: 'Enter' })
    expect(enter).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(actions.cancel).not.toHaveBeenCalled()

    // Escape inside the dialog closes it and cancels.
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(actions.cancel).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()

    // Keys while not recording are ignored.
    act(() => { redlineStore.patch({ phase: 'idle', marks: [] }) })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('finalizing progress and notices', () => {
  it('renders every finalizing progress variant in both copy modes', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(1_000_000))
    const cases: { name: string; state: Partial<RedlineState>; fallback: RegExp | string; translated: RegExp | string }[] = [
      { name: 'fallback finalizing', state: {}, fallback: '正在生成…', translated: 'tr:finalizing' },
      { name: 'status line', state: { statusLine: '自定义状态' }, fallback: '自定义状态', translated: '自定义状态' },
      { name: 'brief step', state: { progress: { step: 'brief', done: 1, total: 1 } }, fallback: '生成简报', translated: 'tr:progress.brief' },
      { name: 'zero done', state: { progress: { step: 'transcribe', done: 0, total: 3 } }, fallback: '分段转写 0/3 段', translated: 'tr:progress.transcribe 0/3 tr:progress.unit' },
      { name: 'all done', state: { progress: { step: 'transcribe', done: 3, total: 3 } }, fallback: '分段转写 3/3 段', translated: 'tr:progress.transcribe 3/3 tr:progress.unit' },
      { name: 'no start baseline', state: { progress: { step: 'transcribe', done: 1, total: 2 } }, fallback: '分段转写 1/2 段', translated: 'tr:progress.transcribe 1/2 tr:progress.unit' },
      { name: 'future baseline clamps to 1s', state: { progress: { step: 'transcribe', done: 1, total: 2, startedAtMs: 1_005_000 } }, fallback: '分段转写 1/2 段 · 预计剩余约 1 秒', translated: 'tr:progress.transcribe 1/2 tr:progress.unit · tr:progress.remaining'.replace('{s}', '1') },
      { name: 'remaining estimate', state: { progress: { step: 'transcribe', done: 1, total: 3, startedAtMs: 996_000 } }, fallback: '分段转写 1/3 段 · 预计剩余约 8 秒', translated: 'tr:progress.transcribe 1/3 tr:progress.unit · tr:progress.remaining'.replace('{s}', '8') },
    ]
    for (const variant of cases) {
      for (const t of [undefined, makeT()] as const) {
        cleanup()
        renderOverlay(t, stateWith({ phase: 'finalizing', captureId: 'cap_1', ...variant.state }))
        const expected = t === undefined ? variant.fallback : variant.translated
        const capsule = screen.getByText(variant.state.statusLine !== undefined && variant.state.progress === undefined && t !== undefined
          ? '自定义状态' : expected as string)
        expect(capsule).toBeTruthy()
        expect(screen.getByText('cap_1')).toBeTruthy()
      }
    }
  })

  it('renders a finalizing capsule without a capture id', () => {
    renderOverlay(undefined, stateWith({ phase: 'finalizing', marks: [] }))
    expect(screen.getByText('正在生成…')).toBeTruthy()
  })

  it('highlights upload, transcribe and brief steps with done and pending states', () => {
    const cases: {
      state: Partial<RedlineState>
      t: T
      expected: string
      statuses: [string, string, string]
    }[] = [
      {
        state: { statusLine: '自定义状态' }, t: undefined, expected: '上传',
        statuses: ['active', 'pending', 'pending'],
      },
      {
        state: { statusLine: '分段转写与生成简报…' }, t: undefined, expected: '转写',
        statuses: ['done', 'active', 'pending'],
      },
      {
        state: { statusLine: 'tr:transcribing' }, t: makeT(), expected: 'tr:step.transcribe',
        statuses: ['done', 'active', 'pending'],
      },
      {
        state: { progress: { step: 'transcribe', done: 1, total: 2 } }, t: undefined, expected: '转写',
        statuses: ['done', 'active', 'pending'],
      },
      {
        state: { progress: { step: 'brief', done: 0, total: 1 } }, t: makeT(), expected: 'tr:step.brief',
        statuses: ['done', 'done', 'active'],
      },
    ]
    for (const entry of cases) {
      cleanup()
      const { container } = renderOverlay(entry.t, stateWith({ phase: 'finalizing', captureId: 'cap_1', ...entry.state }))
      const steps = Array.from(container.querySelectorAll('[data-redline-steps] [data-step]'))
      expect(steps.map(step => step.textContent?.replace(/^✓/, ''))).toEqual([
        entry.t === undefined ? '上传' : 'tr:step.upload',
        entry.t === undefined ? '转写' : 'tr:step.transcribe',
        entry.t === undefined ? '简报' : 'tr:step.brief',
      ])
      expect(steps.map(step => step.className)).toEqual([
        `redline-step redline-step--${entry.statuses[0]}`,
        `redline-step redline-step--${entry.statuses[1]}`,
        `redline-step redline-step--${entry.statuses[2]}`,
      ])
      const active = container.querySelector('.redline-step--active')
      expect(active?.textContent).toContain(entry.expected)
    }
  })

  it('renders permission notices with retry and dismiss actions', () => {
    for (const kind of ['mic', 'screen'] as const) {
      for (const t of [undefined, makeT()] as const) {
        cleanup()
        const actions = makeActions()
        renderOverlay(t, stateWith({
          lastSessionId: 'last-s',
          notice: { kind, message: `${kind} reason` },
        }), actions)
        const title = kind === 'mic' ? (t === undefined ? '麦克风权限被拒' : 'tr:notice.mic.title') : (t === undefined ? '屏幕录制权限被拒' : 'tr:notice.screen.title')
        expect(screen.getByText(title)).toBeTruthy()
        expect(screen.getByText(`${kind} reason`)).toBeTruthy()
        const requestLabel = t === undefined ? '请求授权' : 'tr:notice.screen.request'
        if (kind === 'screen') {
          fireEvent.click(screen.getByRole('button', { name: requestLabel }))
          expect(actions.requestPermission).toHaveBeenCalledTimes(1)
        } else {
          expect(screen.queryByRole('button', { name: requestLabel })).toBeNull()
        }
        fireEvent.click(screen.getByRole('button', { name: t === undefined ? '重试' : 'tr:notice.retry' }))
        expect(actions.dismissNotice).toHaveBeenCalledTimes(1)
        expect(actions.start).toHaveBeenCalledWith('last-s')
        fireEvent.click(screen.getByRole('button', { name: t === undefined ? '知道了' : 'tr:notice.dismiss' }))
        expect(actions.dismissNotice).toHaveBeenCalledTimes(2)
      }
    }
  })

  it('renders the interrupted dialog with default and explicit reasons', () => {
    for (const reason of [undefined, '会话已切换'] as const) {
      for (const t of [undefined, makeT()] as const) {
        cleanup()
        const actions = makeActions()
        renderOverlay(t, stateWith({ phase: 'interrupted', interruptReason: reason }), actions)
        const dialog = screen.getByRole('dialog')
        expect(dialog.textContent).toContain(t === undefined ? '红线捕获已中断' : 'tr:interrupt.title')
        if (t === undefined) {
          expect(dialog.textContent).toContain('原因：')
          expect(dialog.textContent).toContain(reason ?? '上下文已变化')
        } else {
          expect(dialog.textContent).toContain('tr:interrupt.body')
        }
        fireEvent.click(screen.getByRole('button', { name: t === undefined ? '丢弃并退出' : 'tr:interrupt.discard' }))
        fireEvent.click(screen.getByRole('button', { name: t === undefined ? '保存并继续生成' : 'tr:interrupt.save' }))
        expect(actions.discardInterrupted).toHaveBeenCalledOnce()
        expect(actions.saveInterrupted).toHaveBeenCalledOnce()
      }
    }
  })
})

describe('annotation surface, marks, tray and toolbar', () => {
  it('draws every mark kind, handles empty glyph inputs and clamps number bubbles', () => {
    const root = newRoot()
    const region = makeRegion(root)
    findMock.mockReturnValue(region)
    const marks: UIMark[] = [
      anchorMark,
      { id: 'm2', no: 2, type: 'pen', tMs: 65000, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, points: [{ x: 0, y: 0 }] },
      { id: 'm3', no: 3, type: 'arrow', tMs: 1000, bbox: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, points: [{ x: 0.9, y: 0.9 }, { x: 0.5, y: 0.5 }] },
      { id: 'm4', no: 4, type: 'arrow', tMs: 1500, bbox: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 } },
      { id: 'm5', no: 5, type: 'region', tMs: 2000, bbox: { x: 0.9, y: 0.9, w: 0.1, h: 0.1 } },
      { id: 'm6', no: 6, type: 'highlight', tMs: 2000, bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, anchor: { text: '高亮' }, frameError: '权限不足' },
      { id: 'm7', no: 7, type: 'laser' as UIMark['type'], tMs: 0, bbox: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 } },
      { id: 'm8', no: 8, type: 'pen', tMs: 0, bbox: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } },
    ]
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const actions = makeActions()
      const { container } = renderOverlay(t, stateWith({
        phase: 'recording', captureId: 'cap_1', startedAtMs: Date.now(), startedPerfMs: 0,
        documentId: 'doc-1', marks, sessionId: 's1',
      }), actions)
      const surface = container.querySelector('[data-redline-surface]') as HTMLElement
      expect(surface).toBeTruthy()
      expect(surface.style.pointerEvents).toBe('auto')
      const markSvg = surface.querySelector('svg')!
      expect(markSvg.querySelectorAll('polyline').length).toBeGreaterThanOrEqual(1)
      expect(markSvg.querySelectorAll('line').length).toBeGreaterThanOrEqual(1)
      expect(markSvg.querySelectorAll('polygon').length).toBeGreaterThanOrEqual(1)
      expect(markSvg.querySelectorAll('rect').length).toBeGreaterThanOrEqual(2)

      const tray = container.querySelector('[data-redline-tray]') as HTMLElement
      expect(tray.textContent).toContain(t === undefined ? '标记 8 处' : 'tr:tray.header'.replace('{n}', '8'))
      expect(tray.textContent).toContain(t === undefined ? '所述滑套' : '所述滑套')
      expect(tray.textContent).toContain(t === undefined ? '（无文本锚点）' : 'tr:tray.noAnchor')
      expect(tray.textContent).toContain(t === undefined ? '缺帧' : 'tr:tray.missingFrame')
      expect(tray.textContent).toContain('laser')

      for (const key of ['pen', 'arrow', 'region', 'highlight']) {
        const zh = { pen: '红笔', arrow: '箭头', region: '圈选', highlight: '高亮块' }[key]!
        const button = screen.getByRole('button', { name: t === undefined ? zh : `tr:tool.${key}` })
        expect(button.getAttribute('aria-pressed')).toBe(key === 'pen' ? 'true' : 'false')
        fireEvent.click(button)
        expect(button.getAttribute('aria-pressed')).toBe('true')
      }
      fireEvent.click(screen.getByRole('button', { name: t === undefined ? '撤销' : 'tr:tool.undo' }))
      expect(actions.undo).toHaveBeenCalledOnce()
    }
  })

  it('disables undo without marks and hides the toolbar outside recording while keeping the surface', () => {
    for (const t of [undefined, makeT()] as const) {
      cleanup()
      const root = newRoot()
      findMock.mockReturnValue(makeRegion(root))
      const { container } = renderOverlay(t, stateWith({ phase: 'recording', captureId: 'cap_1', marks: [] }))
      const undo = screen.getByRole('button', { name: t === undefined ? '撤销' : 'tr:tool.undo' }) as HTMLButtonElement
      expect(undo.disabled).toBe(true)
      expect(container.querySelector('[data-redline-toolbar]')).toBeTruthy()

      cleanup()
      const idleRoot = newRoot()
      findMock.mockReturnValue(makeRegion(idleRoot))
      const second = renderOverlay(t, stateWith({ phase: 'idle', marks: [anchorMark] }))
      expect(second.container.querySelector('[data-redline-surface]')).toBeTruthy()
      expect(second.container.querySelector('[data-redline-toolbar]')).toBeNull()
      const surface = second.container.querySelector('[data-redline-surface]') as HTMLElement
      expect(surface.style.pointerEvents).toBe('none')
      expect(surface.style.cursor).toBe('default')
    }
  })
})

describe('drawing marks with pointer events', () => {
  function setup(state: Partial<RedlineState> = {}) {
    const root = newRoot()
    root.scrollLeft = 12
    root.scrollTop = 34
    const region = makeRegion(root)
    findMock.mockReturnValue(region)
    const actions = makeActions()
    const utils = renderOverlay(undefined, stateWith({
      phase: 'recording', captureId: 'cap_1', startedAtMs: Date.now(), startedPerfMs: 1000,
      documentId: 'doc-1', documentRevision: 'rev-1', marks: [], ...state,
    }), actions)
    const surface = utils.container.querySelector('[data-redline-surface]') as HTMLElement
    const capture = vi.fn()
    Object.defineProperty(surface, 'setPointerCapture', { value: capture, configurable: true })
    return { ...utils, actions, region, surface, capture }
  }

  it('draws pen marks with clamped points and viewport facts', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000)
    const { actions, surface, capture, region } = setup()
    pointer(surface, 'pointerdown', { clientX: region.left + 80, clientY: region.top + 60, pointerId: 7 })
    expect(capture).toHaveBeenCalledWith(7)
    // Tiny movement is ignored; larger movements append pen points.
    pointer(surface, 'pointermove', { clientX: region.left + 80.1, clientY: region.top + 60.1 })
    pointer(surface, 'pointermove', { clientX: region.left + 200, clientY: region.top + 150 })
    pointer(surface, 'pointermove', { clientX: region.left + 400, clientY: region.top + 300 })
    anchorMock.mockReturnValueOnce({ text: '锚点文本', claimNumber: 2, paragraphId: 'p-1', selector: 'p' })
    pointer(surface, 'pointerup', { clientX: region.left, clientY: region.top })
    expect(actions.addMark).toHaveBeenCalledOnce()
    const mark = actions.addMark.mock.calls[0]![0]
    expect(mark.type).toBe('pen')
    expect(mark.tMs).toBe(4000)
    expect(mark.endMs).toBe(4000)
    expect(mark.points).toEqual([{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }])
    expect(mark.bbox).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 })
    expect(mark.anchor).toEqual({ text: '锚点文本', claimNumber: 2, paragraphId: 'p-1', selector: 'p', documentRevision: 'rev-1' })
    expect(mark.viewport).toEqual({
      width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio,
      scrollX: 12, scrollY: 34, contentWidth: 400, contentHeight: 300,
    })
    expect(anchorMock).toHaveBeenCalledWith(expect.closeTo(region.left + 0.6 * 400), expect.closeTo(region.top + 0.6 * 300), region, surface)
  })

  it('ignores short pen strokes, rejects tiny arrows and tiny boxes, and supports arrow/region/highlight marks', () => {
    vi.spyOn(performance, 'now').mockReturnValue(3000)
    const { actions, surface, region } = setup({ startedPerfMs: undefined, documentRevision: undefined })
    // Pen with fewer than 3 points is discarded.
    pointer(surface, 'pointerdown', { clientX: region.left + 20, clientY: region.top + 20 })
    pointer(surface, 'pointerup', { clientX: region.left + 20, clientY: region.top + 20 })
    expect(actions.addMark).not.toHaveBeenCalled()

    // Arrow: select tool, draw a tiny arrow then a valid one.
    fireEvent.click(screen.getByRole('button', { name: '箭头' }))
    pointer(surface, 'pointerdown', { clientX: region.left + 100, clientY: region.top + 100 })
    pointer(surface, 'pointermove', { clientX: region.left + 101, clientY: region.top + 100 })
    pointer(surface, 'pointerup', { clientX: region.left + 101, clientY: region.top + 100 })
    expect(actions.addMark).not.toHaveBeenCalled()

    pointer(surface, 'pointerdown', { clientX: region.left + 100, clientY: region.top + 100 })
    pointer(surface, 'pointermove', { clientX: region.left + 300, clientY: region.top + 200 })
    pointer(surface, 'pointerup', { clientX: region.left + 300, clientY: region.top + 200 })
    expect(actions.addMark).toHaveBeenCalledTimes(1)
    const arrow = actions.addMark.mock.calls[0]![0]
    expect(arrow.type).toBe('arrow')
    expect(arrow.points).toEqual([{ x: 0.25, y: 1 / 3 }, { x: 0.75, y: 2 / 3 }])
    expect(arrow.tMs).toBe(0)
    expect(arrow.endMs).toBe(0)
    expect(arrow.anchor).toBeUndefined()
    expect(arrow.viewport?.scrollX).toBe(12)

    // Region: tiny box ignored, valid box creates a mark without points.
    fireEvent.click(screen.getByRole('button', { name: '圈选' }))
    pointer(surface, 'pointerdown', { clientX: region.left + 50, clientY: region.top + 50 })
    pointer(surface, 'pointermove', { clientX: region.left + 51, clientY: region.top + 51 })
    pointer(surface, 'pointerup', { clientX: region.left + 51, clientY: region.top + 51 })
    expect(actions.addMark).toHaveBeenCalledTimes(1)

    pointer(surface, 'pointerdown', { clientX: region.left + 100, clientY: region.top + 100 })
    pointer(surface, 'pointermove', { clientX: region.left + 200, clientY: region.top + 200 })
    pointer(surface, 'pointerup', { clientX: region.left + 200, clientY: region.top + 200 })
    expect(actions.addMark).toHaveBeenCalledTimes(2)
    const regionMark = actions.addMark.mock.calls[1]![0]
    expect(regionMark.type).toBe('region')
    expect(regionMark.points).toBeUndefined()
    expect(regionMark.bbox).toEqual({ x: 0.25, y: 1 / 3, w: 0.25, h: 1 / 3 })

    // Highlight uses the same box path.
    fireEvent.click(screen.getByRole('button', { name: '高亮块' }))
    pointer(surface, 'pointerdown', { clientX: region.left + 10, clientY: region.top + 10 })
    pointer(surface, 'pointermove', { clientX: region.left + 110, clientY: region.top + 110 })
    pointer(surface, 'pointerup', { clientX: region.left + 110, clientY: region.top + 110 })
    expect(actions.addMark).toHaveBeenCalledTimes(3)
    expect(actions.addMark.mock.calls[2]![0].type).toBe('highlight')
  })

  it('ignores pointer input outside recording or with the cancel dialog and clears drafts on pointercancel', () => {
    const { actions, surface, region } = setup()
    // Start a draft then cancel it.
    pointer(surface, 'pointerdown', { clientX: region.left + 100, clientY: region.top + 100 })
    pointer(surface, 'pointermove', { clientX: region.left + 200, clientY: region.top + 200 })
    pointer(surface, 'pointercancel', { clientX: region.left + 200, clientY: region.top + 200 })
    pointer(surface, 'pointermove', { clientX: region.left + 220, clientY: region.top + 220 })
    pointer(surface, 'pointerup', { clientX: region.left + 220, clientY: region.top + 220 })
    expect(actions.addMark).not.toHaveBeenCalled()

    // Pointer up without a draft is ignored.
    pointer(surface, 'pointerup', { clientX: region.left + 120, clientY: region.top + 120 })
    expect(actions.addMark).not.toHaveBeenCalled()

    // With the cancel dialog open, pointer down does nothing.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    pointer(surface, 'pointerdown', { clientX: region.left + 120, clientY: region.top + 120 })
    pointer(surface, 'pointerup', { clientX: region.left + 120, clientY: region.top + 120 })
    expect(actions.addMark).not.toHaveBeenCalled()

    // Outside recording the surface stays visible with old marks but ignores pointers.
    cleanup()
    const root = newRoot()
    findMock.mockReturnValue(makeRegion(root))
    const idleActions = makeActions()
    const { container } = renderOverlay(undefined, stateWith({ phase: 'idle', marks: [anchorMark] }), idleActions)
    const idleSurface = container.querySelector('[data-redline-surface]') as HTMLElement
    pointer(idleSurface, 'pointerdown', { clientX: 110, clientY: 60 })
    pointer(idleSurface, 'pointerup', { clientX: 110, clientY: 60 })
    expect(idleActions.addMark).not.toHaveBeenCalled()
  })
})

describe('timers and region/context effects', () => {
  it('updates the elapsed clock on a 250 ms interval while recording', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(10_000))
    const actions = makeActions()
    renderOverlay(undefined, stateWith({
      phase: 'recording', captureId: 'cap_1', startedAtMs: 10_000, marks: [],
    }), actions)
    expect(screen.getByText('0:00')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(1250) })
    expect(screen.getByText('0:01')).toBeTruthy()
  })

  it('recomputes the doc region, skips redundant updates, listens to resize and stops on unmount', () => {
    vi.useFakeTimers()
    const root = newRoot()
    const base = makeRegion(root)
    const variants: (DocRegion | null)[] = [
      null,
      base,
      { ...base },
      { ...base, left: 101 },
      { ...base, left: 101, top: 51 },
      { ...base, left: 101, top: 51, width: 401 },
      { ...base, left: 101, top: 51, width: 401, height: 301 },
      { ...base, left: 101, top: 51, width: 401, height: 301, documentId: 'doc-2' },
      null,
    ]
    let index = 0
    findMock.mockImplementation(() => variants[index++] ?? null)
    const { unmount } = renderOverlay(undefined, stateWith({ phase: 'recording', marks: [] }))
    // Initial update consumed the first null.
    expect(findMock).toHaveBeenCalledTimes(1)
    for (let i = 1; i < variants.length; i += 1) {
      act(() => { window.dispatchEvent(new Event('resize')) })
    }
    expect(findMock).toHaveBeenCalledTimes(variants.length)
    expect(screen.queryByRole('dialog')).toBeNull()

    // The 300 ms interval also refreshes the region.
    index = 0
    variants[index] = base
    act(() => { vi.advanceTimersByTime(300) })
    expect(findMock).toHaveBeenCalledTimes(variants.length + 1)

    unmount()
    const calls = findMock.mock.calls.length
    act(() => { window.dispatchEvent(new Event('resize')) })
    expect(findMock).toHaveBeenCalledTimes(calls)
  })

  it('clears the region when the overlay becomes inactive', () => {
    const root = newRoot()
    findMock.mockReturnValue(makeRegion(root))
    const actions = makeActions()
    renderOverlay(undefined, stateWith({ phase: 'recording', captureId: 'cap_1', marks: [] }), actions)
    cleanup()
    renderOverlay(undefined, stateWith({ phase: 'idle', marks: [] }), actions)
    expect(document.querySelector('[data-redline-surface]')).toBeNull()
  })

  it('interrupts on session, document, revision and closed-document changes', () => {
    vi.useFakeTimers()
    const root = newRoot()
    const region = makeRegion(root)

    const run = (state: Partial<RedlineState>, next: DocRegion | null, expected?: string): void => {
      cleanup()
      const actions = makeActions()
      findMock.mockReset()
      findMock.mockReturnValue(next)
      renderOverlay(undefined, stateWith({
        phase: 'recording', captureId: 'cap_1', startedAtMs: Date.now(),
        sessionId: 's1', lastSessionId: 's1', documentId: 'doc-1', documentRevision: 'rev-1',
        marks: [], ...state,
      }), actions)
      act(() => { vi.advanceTimersByTime(500) })
      if (expected === undefined) expect(actions.contextInterrupted).not.toHaveBeenCalled()
      else expect(actions.contextInterrupted).toHaveBeenCalledWith(expected)
    }

    run({ sessionId: 's2' }, region, '会话已切换')
    run({ lastSessionId: undefined }, region)
    run({ sessionId: undefined }, region)
    run({}, null, '审阅稿已关闭或切换标签')
    run({}, { ...region, documentId: 'doc-2' }, '文档已切换')
    run({}, { ...region, documentRevision: 'rev-2' }, '文档版本已变化')
    run({}, region)
    run({ lastSessionId: 's1', sessionId: 's1', documentId: undefined, documentRevision: undefined }, { ...region, documentId: 'other', documentRevision: 'other' })

    // Leaving the recording phase or switching capture ids before the same tick stops checks.
    cleanup()
    const stoppedActions = makeActions()
    findMock.mockReturnValue(region)
    renderOverlay(undefined, stateWith({
      phase: 'recording', captureId: 'cap_1', sessionId: 's2', lastSessionId: 's1', marks: [],
    }), stoppedActions)
    act(() => {
      redlineStore.patch({ phase: 'finalizing' })
      vi.advanceTimersByTime(500)
    })
    expect(stoppedActions.contextInterrupted).not.toHaveBeenCalled()

    cleanup()
    const switchedActions = makeActions()
    findMock.mockReturnValue(region)
    renderOverlay(undefined, stateWith({
      phase: 'recording', captureId: 'cap_1', sessionId: 's2', lastSessionId: 's1', marks: [],
    }), switchedActions)
    act(() => {
      redlineStore.patch({ captureId: 'cap_other' })
      vi.advanceTimersByTime(500)
    })
    expect(switchedActions.contextInterrupted).not.toHaveBeenCalled()
  })

  it('drops a draft when the document region disappears mid-draw', () => {
    vi.useFakeTimers()
    const root = newRoot()
    const region = makeRegion(root)
    findMock.mockReturnValue(region)
    const actions = makeActions()
    const { container } = renderOverlay(undefined, stateWith({
      phase: 'recording', captureId: 'cap_1', startedAtMs: Date.now(), startedPerfMs: 0, marks: [],
    }), actions)
    const surface = container.querySelector('[data-redline-surface]') as HTMLElement
    Object.defineProperty(surface, 'setPointerCapture', { value: vi.fn(), configurable: true })
    pointer(surface, 'pointerdown', { clientX: region.left + 50, clientY: region.top + 50 })
    pointer(surface, 'pointermove', { clientX: region.left + 100, clientY: region.top + 100 })
    findMock.mockReturnValue(null)
    act(() => { window.dispatchEvent(new Event('resize')) })
    pointer(surface, 'pointermove', { clientX: region.left + 150, clientY: region.top + 150 })
    pointer(surface, 'pointerup', { clientX: region.left + 150, clientY: region.top + 150 })
    expect(actions.addMark).not.toHaveBeenCalled()
  })
})
