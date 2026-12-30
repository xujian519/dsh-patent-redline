import { vi } from 'vitest'
import type { RedlineActions } from '../src/client/actions'

/** Build a full set of action stubs for component tests. */
export function makeActions() {
  return {
    start: vi.fn<RedlineActions['start']>(),
    stop: vi.fn<RedlineActions['stop']>(),
    cancel: vi.fn<RedlineActions['cancel']>(),
    addMark: vi.fn<RedlineActions['addMark']>(),
    undo: vi.fn<RedlineActions['undo']>(),
    contextInterrupted: vi.fn<RedlineActions['contextInterrupted']>(),
    saveInterrupted: vi.fn<RedlineActions['saveInterrupted']>(),
    discardInterrupted: vi.fn<RedlineActions['discardInterrupted']>(),
    retry: vi.fn<RedlineActions['retry']>(),
    discard: vi.fn<RedlineActions['discard']>(),
    injectQuote: vi.fn<RedlineActions['injectQuote']>(() => true),
    closePreview: vi.fn<RedlineActions['closePreview']>(),
    dismissNotice: vi.fn<RedlineActions['dismissNotice']>(),
    requestPermission: vi.fn<RedlineActions['requestPermission']>(),
  }
}

/** Translator stub that makes translated copy distinguishable from fallbacks. */
export function makeT(): (key: string) => string {
  return (key: string) => `tr:${key}`
}
