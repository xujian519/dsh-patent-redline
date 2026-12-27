// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/client/host-api', () => ({
  fetchSettings: vi.fn(),
}))

import { fetchSettings } from '../src/client/host-api'
import { RedlineSettings } from '../src/client/RedlineSettings'
import { makeT } from './client-helpers'
import type { SettingsResult } from '../src/shared/types'

const fetchMock = vi.mocked(fetchSettings)

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

beforeEach(() => {
  fetchMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('RedlineSettings', () => {
  it('shows loading, then local provider details with fallback copy', async () => {
    const pending = deferred<SettingsResult>()
    fetchMock.mockReturnValueOnce(pending.promise)
    render(<RedlineSettings />)
    expect(screen.getByText('读取中…')).toBeTruthy()
    expect(screen.getByText('红线标注（Redline）')).toBeTruthy()
    expect(screen.getByText('转写供应商')).toBeTruthy()
    expect(screen.getByText('原始捕获包')).toBeTruthy()
    expect(screen.getByText('Agent 工具')).toBeTruthy()

    await act(async () => {
      pending.resolve({
        ok: true,
        provider: { id: 'sensevoice', name: 'SenseVoice', location: 'host-local' },
        tools: ['redline_inspect', 'redline_zoom'],
      })
    })
    expect(await screen.findByText('SenseVoice（sensevoice · 本地）')).toBeTruthy()
  })

  it('uses translated copy for loading, local and remote provider rows', async () => {
    const pending = deferred<SettingsResult>()
    fetchMock.mockReturnValueOnce(pending.promise)
    render(<RedlineSettings t={makeT()} />)
    expect(screen.getByText('tr:settings.provider.loading')).toBeTruthy()
    expect(screen.getByText('tr:settings.title')).toBeTruthy()
    expect(screen.getByText('tr:settings.provider')).toBeTruthy()
    expect(screen.getByText('tr:settings.storage')).toBeTruthy()
    expect(screen.getByText('tr:settings.storage.value')).toBeTruthy()
    expect(screen.getByText('tr:settings.tools')).toBeTruthy()
    expect(screen.getByText('tr:settings.tools.value')).toBeTruthy()

    await act(async () => {
      pending.resolve({ ok: true, provider: { id: 'p1', name: 'Provider', location: 'host-local' }, tools: [] })
    })
    expect(await screen.findByText('Provider（p1 · tr:settings.provider.local）')).toBeTruthy()

    fetchMock.mockResolvedValueOnce({ ok: true, provider: { id: 'p2', name: 'Cloud', location: 'remote' }, tools: [] })
    cleanup()
    render(<RedlineSettings t={makeT()} />)
    expect(await screen.findByText('Cloud（p2 · tr:settings.provider.remote）')).toBeTruthy()
  })

  it('reports a null provider as the global setting with fallback and translated copy', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, provider: null, tools: [] })
    render(<RedlineSettings />)
    expect(await screen.findByText('跟随 DSH 全局语音设置（不单独选择）')).toBeTruthy()
    cleanup()

    fetchMock.mockResolvedValueOnce({ ok: true, provider: null, tools: [] })
    render(<RedlineSettings t={makeT()} />)
    expect(await screen.findByText('tr:settings.provider.value')).toBeTruthy()
  })

  it('shows remote provider fallback copy when translation is absent', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, provider: { id: 'cloud', name: 'Cloud', location: 'cloud' }, tools: [] })
    render(<RedlineSettings />)
    expect(await screen.findByText('Cloud（cloud · 非本地（可能上传云端，注意保密））')).toBeTruthy()
  })

  it('treats a failed settings request as a null provider', async () => {
    fetchMock.mockRejectedValueOnce(new Error('host down'))
    render(<RedlineSettings />)
    expect(await screen.findByText('跟随 DSH 全局语音设置（不单独选择）')).toBeTruthy()
  })

  it('ignores late resolve and reject after unmount', async () => {
    const resolved = deferred<SettingsResult>()
    fetchMock.mockReturnValueOnce(resolved.promise)
    const first = render(<RedlineSettings />)
    first.unmount()
    resolved.resolve({ ok: true, provider: { id: 'p', name: 'P', location: 'host-local' }, tools: [] })
    await Promise.resolve()

    const rejected = deferred<SettingsResult>()
    fetchMock.mockReturnValueOnce(rejected.promise)
    const second = render(<RedlineSettings />)
    second.unmount()
    rejected.reject(new Error('late failure'))
    await Promise.resolve()
    await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(2) })
  })
})
