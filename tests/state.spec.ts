import { afterEach, describe, expect, it, vi } from 'vitest'
import { redlineStore } from '../src/client/state'

afterEach(() => {
  redlineStore.set({ phase: 'idle', marks: [] })
})

describe('redlineStore', () => {
  it('notifies subscribers on set and patch and stops after unsubscribe', () => {
    const initial = redlineStore.getSnapshot()
    expect(initial).toEqual({ phase: 'idle', marks: [] })

    const first = vi.fn()
    const second = vi.fn()
    const unsubscribeFirst = redlineStore.subscribe(first)
    const unsubscribeSecond = redlineStore.subscribe(second)

    const next = { phase: 'recording' as const, marks: [], captureId: 'cap_x' }
    redlineStore.set(next)
    expect(redlineStore.getSnapshot()).toBe(next)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)

    redlineStore.patch({ statusLine: 'uploading' })
    expect(redlineStore.getSnapshot()).toMatchObject({ phase: 'recording', captureId: 'cap_x', statusLine: 'uploading' })
    expect(first).toHaveBeenCalledTimes(2)

    unsubscribeFirst()
    unsubscribeSecond()
    redlineStore.patch({ phase: 'idle' })
    expect(first).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledTimes(2)
  })
})
