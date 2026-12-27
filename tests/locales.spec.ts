import { describe, expect, it } from 'vitest'
import { DICTIONARIES, NS } from '../src/client/locales'

describe('locale dictionaries', () => {
  it('registers zh and en dictionaries with symmetric keys under the redline namespace', () => {
    expect(NS).toBe('redline')
    expect(Object.keys(DICTIONARIES).sort()).toEqual(['en', 'zh'])
    const zh = DICTIONARIES['zh']!
    const en = DICTIONARIES['en']!
    expect(zh['button']).toBe('红线')
    expect(en['button']).toBeTruthy()
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})
