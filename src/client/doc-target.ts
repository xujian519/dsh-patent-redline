/**
 * Locate the document preview inside the right sidebar and derive the
 * document identity / revision fallback (PLAN Q6, Q12).
 *
 * The shell renders the right sidebar with stable data attributes
 * (`data-sidebar-right-session`, `data-sidebar-right-tab`); the CSS module
 * class names are hashed, so we rely only on those attributes and geometry.
 */
import type { MarkAnchor } from '../shared/types'

/** Bounding box of the active document content area in viewport coordinates. */
export interface DocRegion {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly documentId: string
  readonly documentRevision: string
  readonly root: Element
}

/** FNV-1a 32-bit hash as 8 hex digits. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function visibleRect(el: Element): DOMRect | null {
  const rect = el.getBoundingClientRect()
  if (rect.width < 80 || rect.height < 60) return null
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return null
  return rect
}

/** Find the active right-sidebar document content element. */
export function findDocElement(): { element: Element; tabId: string; occurrence: string } | null {
  const sessions = Array.from(document.querySelectorAll('[data-sidebar-right-session]'))
    .filter(el => !(el as HTMLElement).hidden)
  let best: { element: Element; tabId: string; occurrence: string; area: number } | null = null
  for (const session of sessions) {
    const rootRect = visibleRect(session)
    if (rootRect === null) continue
    const tabs = Array.from(session.querySelectorAll('[data-sidebar-right-tab]'))
    for (const tab of tabs) {
      const rect = visibleRect(tab)
      if (rect === null) continue
      const area = rect.width * rect.height
      if (best === null || area > best.area) {
        best = {
          element: tab,
          tabId: tab.getAttribute('data-sidebar-right-tab') ?? '',
          occurrence: tab.getAttribute('data-sidebar-right-occurrence') ?? '',
          area,
        }
      }
    }
  }
  return best
}

/** Read the document identity and content-hash revision of the active right sidebar document. */
export function findDocRegion(): DocRegion | null {
  const found = findDocElement()
  if (found === null) return null
  const rect = found.element.getBoundingClientRect()
  const text = found.element.textContent as string
  const label = found.occurrence !== '' ? found.occurrence : found.tabId
  const documentId = label !== '' ? label : `right-sidebar-${hashText(text.slice(0, 200))}`
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    documentId,
    documentRevision: hashText(text),
    root: found.element,
  }
}

const SEMANTIC_BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, [data-para], [data-paragraph-id]'

function normalizeText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/**
 * Clip text around a caret offset to the enclosing sentence (or `maxLength`
 * characters), collapsing whitespace. Used for PDF.js text layers where the
 * enclosing DOM block can hold an entire page.
 */
export function clipTextAroundOffset(text: string, offset: number, maxLength = 300): string {
  if (text.length === 0 || maxLength <= 0) return ''
  const clamped = Math.max(0, Math.min(text.length, offset))
  const isStop = (ch: string): boolean => /[。！？；\n]/u.test(ch)
  let start = clamped
  let end = clamped
  const half = Math.max(1, Math.floor(maxLength / 2))
  while (start > 0 && clamped - start < half && !isStop(text.charAt(start - 1))) start -= 1
  while (end < text.length && end - start < maxLength && !isStop(text.charAt(end))) end += 1
  if (end < text.length && end - start < maxLength && isStop(text.charAt(end))) end += 1
  const clipped = normalizeText(text.slice(start, end))
  return clipped.slice(0, maxLength)
}

/** Extract a claim number from anchor text when it names or starts a claim. */
export function claimNumberFromText(text: string): number | undefined {
  const normalized = normalizeText(text)
  const explicit = /(?:权利要求(?!书)|Claims?)\s*([0-9]{1,3})(?![0-9])/iu.exec(normalized)
  const leading = /^[（(]?\s*([0-9]{1,3})\s*[.、．]\s*/u.exec(normalized)
  const raw = explicit?.[1] ?? leading?.[1]
  if (raw === undefined) return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

interface CaretDocument {
  caretRangeFromPoint?(x: number, y: number): Range | null
  caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null
}

function caretAtPoint(
  clientX: number, clientY: number, root: Element, surface: Element | null,
): { element: Element; text: string; offset: number } | undefined {
  const doc = document as Document & CaretDocument
  let node: Node | null = null
  let offset = 0
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(clientX, clientY)
    if (range !== null) { node = range.startContainer; offset = range.startOffset }
  }
  if (node === null && typeof doc.caretPositionFromPoint === 'function') {
    const position = doc.caretPositionFromPoint(clientX, clientY)
    if (position !== null) { node = position.offsetNode; offset = position.offset }
  }
  if (node === null) return undefined
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node instanceof Element ? node : node.parentElement)
  if (element === null || !root.contains(element)) return undefined
  if (surface !== null && (element === surface || surface.contains(element))) return undefined
  const text = node.nodeType === Node.TEXT_NODE ? (node.textContent as string) : (element.textContent as string)
  return { element, text, offset }
}

/** Build a short CSS selector path for an element inside the document root. */
export function selectorFor(element: Element, root: Element): string {
  const parts: string[] = []
  let current: Element | null = element
  let depth = 0
  while (current !== null && current !== root && depth < 8) {
    const tag = current.tagName.toLowerCase()
    const parent: Element | null = current.parentElement
    if (parent === null) break
    const siblings = Array.from(parent.children).filter(child => child.tagName === current!.tagName)
    const index = siblings.indexOf(current) + 1
    parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${String(index)})` : tag)
    current = parent
    depth += 1
  }
  return parts.join(' > ')
}

/** Collect the best text anchor under a viewport point inside the document. */
export function anchorAtPoint(clientX: number, clientY: number, region: DocRegion, surface: Element | null): MarkAnchor {
  const stack = document.elementsFromPoint(clientX, clientY)
  const root = region.root
  let target: Element | undefined
  for (const el of stack) {
    if (surface !== null && (el === surface || surface.contains(el))) continue
    if (el === root || root.contains(el)) { target = el; break }
  }
  const caret = caretAtPoint(clientX, clientY, root, surface)
  const anchorEl = caret?.element ?? target ?? root
  const block = anchorEl.closest(SEMANTIC_BLOCK) ?? anchorEl
  const raw = block as HTMLElement
  const blockText = normalizeText(raw.textContent as string).slice(0, 300)
  let text = blockText
  if (caret !== undefined) {
    const exact = clipTextAroundOffset(caret.text, caret.offset)
    if (exact.length >= 4) text = exact
  }
  const paragraphId = raw.dataset?.['para'] ?? raw.dataset?.['paragraphId'] ?? (block.id !== '' ? block.id : undefined)
  const claimNumber = claimNumberFromText(text) ?? claimNumberFromText(blockText)
  const selector = selectorFor(block, root)
  return {
    ...(text.length > 0 ? { text } : {}),
    ...(selector.length > 0 ? { selector } : {}),
    ...(paragraphId === undefined ? {} : { paragraphId }),
    ...(claimNumber === undefined ? {} : { claimNumber }),
  }
}
