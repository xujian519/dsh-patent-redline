// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RedlineButton } from '../src/client/RedlineButton'
import { redlineStore } from '../src/client/state'
import { makeActions, makeT } from './client-helpers'

beforeEach(() => {
  redlineStore.set({ phase: 'idle', marks: [] })
})

afterEach(() => {
  cleanup()
  redlineStore.set({ phase: 'idle', marks: [] })
})

describe('RedlineButton', () => {
  it('renders the default label, records the session and starts a capture', () => {
    const actions = makeActions()
    render(<RedlineButton actions={actions} sessionId="s1" />)
    const button = screen.getByRole('button', { name: '红线' })
    expect(button.title).toBe('红线标注：开始捕获')
    expect(button.className).toContain('dsh-redline-button')
    expect(button.getAttribute('data-recording')).toBe('false')
    expect(redlineStore.getSnapshot().lastSessionId).toBe('s1')
    button.click()
    expect(actions.start).toHaveBeenCalledWith('s1')
  })

  it('does not patch the store when lastSessionId already matches and uses provided translations', () => {
    redlineStore.set({ phase: 'idle', marks: [], lastSessionId: 's1' })
    const patchSpy = vi.spyOn(redlineStore, 'patch')
    const actions = makeActions()
    render(<RedlineButton actions={actions} sessionId="s1" t={makeT()} />)
    expect(screen.getByRole('button', { name: 'tr:button' })).toBeTruthy()
    expect(patchSpy).not.toHaveBeenCalled()
  })

  it('shows the stop label while recording and calls stop on click', () => {
    redlineStore.set({ phase: 'recording', marks: [], sessionId: 's1' })
    const actions = makeActions()
    render(<RedlineButton actions={actions} sessionId="s1" />)
    const button = screen.getByRole('button', { name: '停止' })
    expect(button.title).toBe('停止红线捕获')
    expect(button.getAttribute('data-recording')).toBe('true')
    button.click()
    expect(actions.stop).toHaveBeenCalledOnce()
    expect(actions.start).not.toHaveBeenCalled()

    cleanup()
    render(<RedlineButton actions={actions} sessionId="s1" t={makeT()} />)
    expect(screen.getByRole('button', { name: 'tr:stop' })).toBeTruthy()
  })
})
