// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  anchorAtPoint, claimNumberFromText, clipTextAroundOffset, findDocElement, findDocRegion, hashText, selectorFor,
  type DocRegion,
} from '../src/client/doc-target'

afterEach(() => {
  document.body.innerHTML = ''
  Reflect.deleteProperty(document, 'caretRangeFromPoint')
  Reflect.deleteProperty(document, 'caretPositionFromPoint')
  Reflect.deleteProperty(document, 'elementsFromPoint')
})

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left, top, width, height, x: left, y: top, right: left + width, bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect
}

function setRect(el: Element, left: number, top: number, width: number, height: number): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => rect(left, top, width, height),
    configurable: true,
  })
}

function setCaretRange(
  fn: ((x: number, y: number) => { startContainer: Node; startOffset: number } | null) | undefined,
): void {
  Object.defineProperty(document, 'caretRangeFromPoint', {
    value: fn, configurable: true, writable: true,
  })
}

function setCaretPosition(
  fn: ((x: number, y: number) => { offsetNode: Node; offset: number } | null) | undefined,
): void {
  Object.defineProperty(document, 'caretPositionFromPoint', {
    value: fn, configurable: true, writable: true,
  })
}

function setElementsFromPoint(fn: (x: number, y: number) => Element[]): void {
  Object.defineProperty(document, 'elementsFromPoint', {
    value: fn, configurable: true, writable: true,
  })
}

function sidebar(options: {
  sessionHidden?: boolean
  sessionRect?: [number, number, number, number] | null
  tabs?: { tabId: string | null; occurrence?: string | null; rect?: [number, number, number, number] | null; text?: string }[]
  hiddenStyle?: 'none'
}): { session: HTMLElement; tabs: HTMLElement[] } {
  const session = document.createElement('div')
  session.setAttribute('data-sidebar-right-session', 's1')
  if (options.sessionHidden === true) session.hidden = true
  if (options.hiddenStyle === 'none') session.style.display = 'none'
  if (options.sessionRect !== null && options.sessionRect !== undefined) {
    setRect(session, ...options.sessionRect)
  }
  const tabs: HTMLElement[] = []
  for (const spec of options.tabs ?? []) {
    const tab = document.createElement('div')
    if (spec.tabId !== null) tab.setAttribute('data-sidebar-right-tab', spec.tabId)
    if (spec.occurrence !== null && spec.occurrence !== undefined) {
      tab.setAttribute('data-sidebar-right-occurrence', spec.occurrence)
    }
    if (spec.rect !== null && spec.rect !== undefined) setRect(tab, ...spec.rect)
    if (spec.text !== undefined) tab.textContent = spec.text
    session.appendChild(tab)
    tabs.push(tab)
  }
  document.body.appendChild(session)
  return { session, tabs }
}

describe('document anchor helpers', () => {
  it('clips the sentence around a caret offset and collapses whitespace', () => {
    const text = '前言。第一段  说明内容，约3毫米。第二段内容。'
    const clipped = clipTextAroundOffset(text, text.indexOf('说明'), 40)
    expect(clipped).toBe('第一段 说明内容，约3毫米。')
    expect(clipTextAroundOffset('', 0)).toBe('')
    expect(clipTextAroundOffset('abc', 1, 0)).toBe('')

    // Offsets before the start and after the end clamp into range.
    expect(clipTextAroundOffset('第一句。第二句。', -5, 20)).toBe('第一句。')
    expect(clipTextAroundOffset('第一句。第二句。', 999, 20)).toBe('')
    expect(clipTextAroundOffset('第一句。第二句。', 6, 20)).toBe('第二句。')

    // Newlines and question/exclamation marks stop the sentence scan.
    expect(clipTextAroundOffset('前文\n后文！再后', 2, 30)).toBe('前文')
    expect(clipTextAroundOffset('甲；乙？丙', 1, 30)).toBe('甲；')
    expect(clipTextAroundOffset('甲；乙？丙', 3, 30)).toBe('乙？')

    // Very small maxLength keeps the around-caret window short.
    expect(clipTextAroundOffset('abcdefghij', 5, 3)).toBe('efg')
    // The trailing stop character is kept when the budget allows it.
    expect(clipTextAroundOffset('甲乙丙丁。戊己', 2, 6)).toBe('甲乙丙丁。')
    // maxLength reached before the stop character does not extend past budget.
    expect(clipTextAroundOffset('甲乙丙丁。戊己', 0, 2)).toBe('甲乙')
  })

  it('extracts claim numbers from explicit references and leading claim paragraphs', () => {
    expect(claimNumberFromText('1. 一种用于精密加工的定位夹具')).toBe(1)
    expect(claimNumberFromText('根据权利要求2所述的定位夹具')).toBe(2)
    expect(claimNumberFromText('Claims 3 and 4')).toBe(3)
    expect(claimNumberFromText('权利要求书11. 一种')).toBeUndefined()
    expect(claimNumberFromText('说明书第一段，约3毫米')).toBeUndefined()
    expect(claimNumberFromText('0. 零号')).toBeUndefined()
    expect(claimNumberFromText('（4）用于测试')).toBeUndefined()
  })

  it('hashes text with FNV-1a as 8 hex digits', () => {
    expect(hashText('')).toBe('811c9dc5')
    expect(hashText('redline')).toMatch(/^[0-9a-f]{8}$/)
    expect(hashText('redline')).not.toBe(hashText('redline!'))
  })
})

describe('sidebar document discovery', () => {
  it('ignores hidden or undersized sessions and tabs and picks the largest visible tab', () => {
    // Hidden session and a session without a sufficient rectangle.
    sidebar({
      sessionHidden: true,
      sessionRect: [0, 0, 500, 500],
      tabs: [{ tabId: 'hidden-session', rect: [0, 0, 500, 500] }],
    })
    sidebar({
      sessionRect: null,
      tabs: [{ tabId: 'no-session-rect', rect: [0, 0, 500, 500] }],
    })
    sidebar({
      sessionRect: [0, 0, 10, 10],
      tabs: [{ tabId: 'tiny-session', rect: [0, 0, 500, 500] }],
    })
    sidebar({
      hiddenStyle: 'none',
      sessionRect: [0, 0, 500, 500],
      tabs: [{ tabId: 'display-none', rect: [0, 0, 500, 500] }],
    })
    // One session with a hidden tab, a too-small tab, and two visible candidates.
    sidebar({
      sessionHidden: true,
      sessionRect: [0, 0, 600, 600],
      tabs: [{ tabId: 'skip', rect: [0, 0, 600, 600] }],
    })
    sidebar({
      sessionRect: [0, 0, 600, 600],
      tabs: [
        { tabId: 'too-small', rect: [0, 0, 100, 100] },
        { tabId: 'invisible', rect: [0, 0, 600, 600] },
        { tabId: 'first', occurrence: 'p1', rect: [10, 20, 300, 300], text: 'first text' },
        { tabId: 'second', rect: [10, 20, 500, 500], text: 'second text' },
        { tabId: 'third', rect: [10, 20, 400, 400], text: 'third text' },
      ],
    })
    // Hide the "invisible" tab through CSS visibility.
    const invisibles = Array.from(document.querySelectorAll('[data-sidebar-right-tab="invisible"]'))
    for (const el of invisibles) (el as HTMLElement).style.visibility = 'hidden'

    const found = findDocElement()
    expect(found?.tabId).toBe('second')
    expect(found?.occurrence).toBe('')
    expect(found?.element.textContent).toBe('second text')
    expect(findDocRegion()).toMatchObject({
      left: 10, top: 20, width: 500, height: 500, documentId: 'second',
      documentRevision: hashText('second text'),
    })
  })

  it('returns null without a visible document and derives ids from occurrence, tab id or content hash', () => {
    expect(findDocElement()).toBeNull()
    expect(findDocRegion()).toBeNull()

    sidebar({
      sessionRect: [0, 0, 400, 300],
      tabs: [{ tabId: 'tab-1', occurrence: 'occurrence-1', rect: [1, 2, 200, 100], text: 'hello world' }],
    })
    expect(findDocRegion()).toMatchObject({ documentId: 'occurrence-1', documentRevision: hashText('hello world') })

    document.body.innerHTML = ''
    sidebar({
      sessionRect: [0, 0, 400, 300],
      tabs: [{ tabId: 'tab-only', rect: [1, 2, 200, 100], text: 'body' }],
    })
    expect(findDocRegion()?.documentId).toBe('tab-only')

    document.body.innerHTML = ''
    sidebar({
      sessionRect: [0, 0, 400, 300],
      tabs: [{ tabId: '', rect: [1, 2, 200, 100], text: 'body text' }],
    })
    expect(findDocRegion()?.documentId).toBe(`right-sidebar-${hashText('body text')}`)
  })

  it('treats missing tab attributes as empty labels', () => {
    const { session, tabs } = sidebar({
      sessionRect: [0, 0, 400, 300],
      tabs: [{ tabId: 'present', occurrence: 'occ', rect: [0, 0, 200, 100] }],
    })
    void session
    const tab = tabs[0]!
    // Simulate a DOM implementation returning null for the matched attribute.
    tab.getAttribute = () => null
    const found = findDocElement()
    expect(found?.tabId).toBe('')
    expect(found?.occurrence).toBe('')
  })
})

describe('selector building', () => {
  it('uses tag names for unique siblings and nth-of-type for repeated tags up to depth 8', () => {
    const root = document.createElement('section')
    const a = document.createElement('p')
    const b = document.createElement('p')
    const span = document.createElement('span')
    root.append(a, b, span)
    const child = document.createElement('em')
    a.appendChild(child)
    document.body.appendChild(root)

    expect(selectorFor(a, root)).toBe('p:nth-of-type(1)')
    expect(selectorFor(span, root)).toBe('span')
    expect(selectorFor(child, root)).toBe('p:nth-of-type(1) > em')
    expect(selectorFor(root, root)).toBe('')

    // Detached element: parent chain ends before reaching the root.
    const detached = document.createElement('div')
    const detachedChild = document.createElement('b')
    detached.appendChild(detachedChild)
    expect(selectorFor(detachedChild, root)).toBe('b')
    expect(selectorFor(detached, root)).toBe('')

    // Depth stops at 8 ancestors.
    let deep = root
    for (let i = 0; i < 10; i += 1) {
      const next = document.createElement('div')
      deep.appendChild(next)
      deep = next
    }
    const parts = selectorFor(deep, root).split(' > ')
    expect(parts).toHaveLength(8)
  })
})

describe('anchorAtPoint', () => {
  function makeRegion(root: Element): DocRegion {
    setRect(root, 100, 50, 400, 300)
    return { left: 100, top: 50, width: 400, height: 300, documentId: 'doc-1', documentRevision: 'rev-1', root }
  }

  it('clips the caret text and reads paragraph, claim and selector facts', () => {
    const root = document.createElement('div')
    const paragraph = document.createElement('p')
    paragraph.setAttribute('data-para', 'para-7')
    paragraph.textContent = '1. 一种定位夹具，其特征在于，所述滑套与阀芯连接。'
    root.appendChild(paragraph)
    document.body.appendChild(root)
    const region = makeRegion(root)

    const textNode = paragraph.firstChild!
    setCaretRange(() => ({ startContainer: textNode, startOffset: 8 }))
    setElementsFromPoint(() => [paragraph])

    const anchor = anchorAtPoint(150, 80, region, null)
    expect(anchor.text).toContain('所述滑套')
    expect(anchor.paragraphId).toBe('para-7')
    expect(anchor.claimNumber).toBe(1)
    expect(anchor.selector).toBe('p')
  })

  it('falls back from paragraphId to id, uses block text when the caret text is short, and omits empty fields', () => {
    const root = document.createElement('div')
    root.id = 'root-id'
    const block = document.createElement('div')
    block.id = 'para-by-id'
    block.setAttribute('data-paragraph-id', 'para-attrs')
    block.textContent = '根据权利要求3所述，包含弹性件。'
    root.appendChild(block)
    document.body.appendChild(root)
    const region = makeRegion(root)

    setElementsFromPoint(() => [block])
    // Short caret text (< 4 chars) falls back to the whole block text.
    setCaretRange(() => ({ startContainer: block.firstChild!, startOffset: 1 }))

    const anchor = anchorAtPoint(110, 60, region, null)
    expect(anchor.text).toBe('根据权利要求3所述，包含弹性件。')
    expect(anchor.paragraphId).toBe('para-attrs')
    expect(anchor.claimNumber).toBe(3)
    expect(anchor.selector).toBe('div')

    // data-paragraph-id wins over id; id is used when both data attributes are absent.
    block.removeAttribute('data-paragraph-id')
    expect(anchorAtPoint(110, 60, region, null).paragraphId).toBe('para-by-id')
    block.removeAttribute('id')
    setCaretRange(() => null)
    setElementsFromPoint(() => [block])
    const plain = anchorAtPoint(110, 60, region, null)
    expect(plain.paragraphId).toBeUndefined()
    expect(plain.text).toBe('根据权利要求3所述，包含弹性件。')
    expect(plain.claimNumber).toBe(3)
  })

  it('uses caretPositionFromPoint when caretRangeFromPoint is absent or returns null', () => {
    const root = document.createElement('div')
    const paragraph = document.createElement('p')
    paragraph.textContent = '所述压杆的另一端设有定位块。'
    root.appendChild(paragraph)
    document.body.appendChild(root)
    const region = makeRegion(root)
    const textNode = paragraph.firstChild!

    setElementsFromPoint(() => [paragraph])
    setCaretPosition(() => ({ offsetNode: textNode, offset: 6 }))
    expect(anchorAtPoint(120, 70, region, null).text).toContain('定位块')

    setCaretRange(() => null)
    expect(anchorAtPoint(120, 70, region, null).text).toContain('定位块')

    setCaretPosition(() => null)
    expect(anchorAtPoint(120, 70, region, null).text).toBe('所述压杆的另一端设有定位块。')

    setCaretRange(undefined)
    setCaretPosition(undefined)
    expect(anchorAtPoint(120, 70, region, null).text).toBe('所述压杆的另一端设有定位块。')
  })

  it('accepts element and non-element caret nodes and rejects nodes outside the root or inside the surface', () => {
    const root = document.createElement('div')
    const block = document.createElement('p')
    block.textContent = '段落文本内容'
    root.appendChild(block)
    const outside = document.createElement('p')
    outside.textContent = '外部文本'
    document.body.append(root, outside)
    const region = makeRegion(root)

    setElementsFromPoint(() => [outside])
    // Element node as caret container.
    setCaretRange(() => ({ startContainer: block, startOffset: 0 }))
    const fromElement = anchorAtPoint(120, 70, region, null)
    expect(fromElement.text).toBe('段落文本内容')

    // Comment node uses its parent element.
    const comment = document.createComment('note')
    block.appendChild(comment)
    setCaretRange(() => ({ startContainer: comment, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, null).text).toBe('段落文本内容')

    // Detached comment has no parent element.
    const detachedComment = document.createComment('detached')
    setCaretRange(() => ({ startContainer: detachedComment, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, null).text).toBe('段落文本内容')

    // Node outside the root is rejected when no stack target is inside either.
    setElementsFromPoint(() => [outside])
    setCaretRange(() => ({ startContainer: outside.firstChild!, startOffset: 0 }))
    const outsideAnchor = anchorAtPoint(120, 70, region, null)
    expect(outsideAnchor.text).toBe('段落文本内容')
    expect(outsideAnchor.selector).toBeUndefined()

    // Surface itself or its descendants are skipped for both the stack and the caret.
    const surface = document.createElement('div')
    const surfaceChild = document.createElement('span')
    surfaceChild.textContent = '浮层文字'
    surface.appendChild(surfaceChild)
    document.body.appendChild(surface)

    setElementsFromPoint(() => [surfaceChild, surface, block])
    setCaretRange(() => ({ startContainer: surfaceChild.firstChild!, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, surface).text).toBe('段落文本内容')

    setElementsFromPoint(() => [surface, block])
    setCaretRange(() => ({ startContainer: surface, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, surface).text).toBe('段落文本内容')

    // A caret inside the document (outside the surface) is still accepted while a surface exists.
    setElementsFromPoint(() => [block])
    setCaretRange(() => ({ startContainer: block.firstChild!, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, surface).text).toBe('段落文本内容')

    // A surface nested inside the document root rejects its descendants and itself.
    const innerSurface = document.createElement('div')
    const innerChild = document.createElement('span')
    innerChild.textContent = '浮层内文字'
    innerSurface.appendChild(innerChild)
    root.appendChild(innerSurface)
    setElementsFromPoint(() => [block])
    setCaretRange(() => ({ startContainer: innerChild.firstChild!, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, innerSurface).text).toBe('段落文本内容')
    setCaretRange(() => ({ startContainer: block, startOffset: 0 }))
    expect(anchorAtPoint(120, 70, region, block).text).toBeTruthy()
    innerSurface.remove()

    setElementsFromPoint(() => [surfaceChild])
    setCaretRange(() => null)
    expect(anchorAtPoint(120, 70, region, surface).selector).toBeUndefined()

    // Stack element equal to the root itself is accepted.
    setElementsFromPoint(() => [root])
    setCaretRange(() => null)
    const rootAnchor = anchorAtPoint(120, 70, region, null)
    expect(rootAnchor.selector).toBeUndefined()
    expect(rootAnchor.text).toBe('段落文本内容')
  })

  it('uses the semantic block under the caret and empty root fallback', () => {
    const root = document.createElement('div')
    const list = document.createElement('ul')
    const item = document.createElement('li')
    item.textContent = '权利要求2所述的装置'
    list.appendChild(item)
    root.appendChild(list)
    document.body.appendChild(root)
    const region = makeRegion(root)

    setElementsFromPoint(() => [item])
    setCaretRange(() => null)
    const anchor = anchorAtPoint(120, 70, region, null)
    expect(anchor.text).toBe('权利要求2所述的装置')
    expect(anchor.claimNumber).toBe(2)
    expect(anchor.selector).toBe('ul > li')

    // Empty document root yields an anchor with no text, selector, paragraph or claim.
    const emptyRoot = document.createElement('div')
    document.body.appendChild(emptyRoot)
    const emptyRegion = makeRegion(emptyRoot)
    setElementsFromPoint(() => [])
    setCaretRange(() => null)
    expect(anchorAtPoint(100, 50, emptyRegion, null)).toEqual({})
  })
})
