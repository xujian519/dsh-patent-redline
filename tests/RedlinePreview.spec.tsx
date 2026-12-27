// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RedlinePreview } from '../src/client/RedlinePreview'
import { redlineStore } from '../src/client/state'
import { makeActions, makeT } from './client-helpers'

const writeText = vi.fn<(text: string) => Promise<void>>()

beforeEach(() => {
  redlineStore.set({ phase: 'idle', marks: [] })
  writeText.mockReset()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  redlineStore.set({ phase: 'idle', marks: [] })
})

describe('RedlinePreview', () => {
  it('hides itself without a brief, while finalizing or for another session', () => {
    const actions = makeActions()
    const { container, rerender } = render(<RedlinePreview actions={actions} sessionId="s1" />)
    expect(container.firstChild).toBeNull()

    redlineStore.set({ phase: 'idle', marks: [], previewBrief: 'BRIEF', sessionId: 's1' })
    rerender(<RedlinePreview actions={actions} sessionId="s2" />)
    expect(container.firstChild).toBeNull()
    rerender(<RedlinePreview actions={actions} sessionId={undefined} />)
    expect(container.firstChild).toBeNull()

    redlineStore.set({ phase: 'finalizing', marks: [], previewBrief: 'BRIEF', sessionId: 's1' })
    rerender(<RedlinePreview actions={actions} sessionId="s1" />)
    expect(container.firstChild).toBeNull()
  })

  it('renders the brief with fallback copy and closes the preview', () => {
    redlineStore.set({ phase: 'idle', marks: [], previewBrief: 'BRIEF TEXT', sessionId: 's1' })
    const actions = makeActions()
    const { container } = render(<RedlinePreview actions={actions} sessionId="s1" />)
    expect(container.querySelector('[data-redline-preview]')?.className).toContain('redline-preview')
    expect(screen.getByText('简报预览 · 纯文本引用 · 不附图片附件')).toBeTruthy()
    expect(screen.getByText('BRIEF TEXT')).toBeTruthy()
    expect(screen.getByRole('button', { name: '复制纯文本简报' })).toBeTruthy()
    const close = screen.getByRole('button', { name: '关闭' })
    expect(close.title).toBe('关闭预览')
    fireEvent.click(close)
    expect(actions.closePreview).toHaveBeenCalledOnce()
  })

  it('uses provided translations and copies the brief with a temporary copied label', async () => {
    vi.useFakeTimers()
    redlineStore.set({ phase: 'idle', marks: [], previewBrief: 'BRIEF TEXT', sessionId: 's1' })
    writeText.mockResolvedValue(undefined)
    const actions = makeActions()
    render(<RedlinePreview actions={actions} sessionId="s1" t={makeT()} />)
    expect(screen.getByText('tr:preview.title')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'tr:preview.copy' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'tr:preview.close' }).title).toBe('tr:preview.closeTitle')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'tr:preview.copy' }))
      await Promise.resolve()
    })
    expect(writeText).toHaveBeenCalledWith('BRIEF TEXT')
    expect(screen.getByRole('button', { name: 'tr:preview.copied' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(1500) })
    expect(screen.getByRole('button', { name: 'tr:preview.copy' })).toBeTruthy()
  })

  it('uses the fallback copied label, ignores clipboard failures and keeps the copy button', async () => {
    vi.useFakeTimers()
    redlineStore.set({ phase: 'idle', marks: [], previewBrief: 'BRIEF TEXT', sessionId: 's1' })
    writeText.mockResolvedValueOnce(undefined)
    const actions = makeActions()
    render(<RedlinePreview actions={actions} sessionId="s1" />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制纯文本简报' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(1500) })
    expect(screen.getByRole('button', { name: '复制纯文本简报' })).toBeTruthy()

    writeText.mockRejectedValueOnce(new Error('clipboard denied'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制纯文本简报' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: '复制纯文本简报' })).toBeTruthy()
  })
})
