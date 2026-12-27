import { describe, expect, it } from 'vitest'
import { claimNumberFromText, clipTextAroundOffset } from '../src/client/doc-target'

describe('document anchor helpers', () => {
  it('clips the sentence around a caret offset and collapses whitespace', () => {
    const text = '前言。第一段  说明内容，约3毫米。第二段内容。'
    const clipped = clipTextAroundOffset(text, text.indexOf('说明'), 40)
    expect(clipped).toBe('第一段 说明内容，约3毫米。')
    expect(clipTextAroundOffset('', 0)).toBe('')
  })

  it('extracts claim numbers from explicit references and leading claim paragraphs', () => {
    expect(claimNumberFromText('1. 一种用于精密加工的定位夹具')).toBe(1)
    expect(claimNumberFromText('根据权利要求2所述的定位夹具')).toBe(2)
    expect(claimNumberFromText('Claims 3 and 4')).toBe(3)
    expect(claimNumberFromText('权利要求书11. 一种')).toBeUndefined()
    expect(claimNumberFromText('说明书第一段，约3毫米')).toBeUndefined()
  })
})
