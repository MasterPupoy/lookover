import { ipcRenderer } from 'electron'
import { buildSelector, defaultSensitivePaths, isSensitive, minimalSelection } from '../shared/logic'
import type { SelectorPart } from '../shared/logic'
import { locateRequestSchema, type locateResultSchema } from '../shared/element-schema'
import { fallbackMatch, identifyingAttributes, locateCandidateLimit, sameLocatePage, selectorConfidence } from '../shared/locate'
import type { z } from 'zod'
import type { Selection } from '../shared/model'

let picking = false
let locked = false
let outline: HTMLDivElement | null = null
let shield: HTMLDivElement | null = null
let sensitivePaths = defaultSensitivePaths
let noteTarget: Element | undefined
let noteTracking: AbortController | undefined
let locationTracking: AbortController | undefined
const hintLetters = 'abcdefghijklmnoqrstuvwxyz' // p switches to mouse picking
const hintElements = new Map<string, { element: Element; badge: HTMLSpanElement }>()
let hintOverlay: HTMLElement | undefined
let hintFrame = 0

function clearHints(): void {
  if (!hintOverlay) return
  hintOverlay.remove()
  cancelAnimationFrame(hintFrame)
  hintFrame = 0
  hintOverlay = undefined
  hintElements.clear()
}
function clearLocation(): void {
  if (!locationTracking) return
  locationTracking.abort()
  locationTracking = undefined
  outline?.remove()
  outline = null
}
function clear(): void {
  clearLocation()
  clearHints()
  picking = false
  locked = false
  noteTracking?.abort()
  noteTracking = undefined
  noteTarget = undefined
  outline?.remove()
  outline = null
  shield?.remove()
  shield = null
}
function highlight(element: Element): void {
  if (!outline) {
    outline = document.createElement('div')
    outline.setAttribute('aria-hidden', 'true')
    Object.assign(outline.style, {
      position: 'fixed', pointerEvents: 'none', zIndex: '2147483647',
      border: '3px solid #ed4b16', background: 'rgba(237,75,22,0.08)',
      boxSizing: 'border-box', borderRadius: '2px'
    })
    document.documentElement.append(outline)
  }
  const rect = element.getBoundingClientRect()
  Object.assign(outline.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
}
function selector(element: Element): string {
  const parts: SelectorPart[] = []
  for (let current: Element | null = element; current; current = current.parentElement) {
    const id = current.id
    const testId = current.getAttribute('data-testid') || undefined
    parts.unshift({
      tag: current.localName,
      id: id && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1 ? id : undefined,
      testId: testId && document.querySelectorAll(`[data-testid=${CSS.escape(testId)}]`).length === 1 ? testId : undefined,
      nth: current.parentElement ? Array.from(current.parentElement.children).filter(sibling => sibling.localName === current!.localName).indexOf(current) + 1 : 1
    })
  }
  return buildSelector(parts)
}
// Never read values or the text inside form controls or editable regions.
const excludedText = 'input, textarea, select, option, script, style, [contenteditable]'
function locateText(element: Element): string {
  if (element.closest(excludedText)) return ''
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT
      return node.matches(excludedText) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
    }
  })
  let text = ''
  for (let node = walker.nextNode(); node && text.length < 2000; node = walker.nextNode()) {
    const chunk = (node as Text).data
    text += (text ? chunk : chunk.trimStart()).slice(0, 2000 - text.length)
  }
  return text.trimEnd()
}

function renderedBox(element: Element): DOMRect | undefined {
  if (!element.checkVisibility({ visibilityProperty: true })) return
  const box = element.getBoundingClientRect()
  if (box.width && box.height) return box
}

function* locateCandidates(saved: Pick<Selection, 'tag' | 'attrs'>, useText: boolean) {
  const elements = document.getElementsByTagNameNS('*', saved.tag)
  // A partial scan could hide a tied or stronger candidate. Fail closed.
  if (elements.length > locateCandidateLimit) return
  for (const element of elements) {
    if (element.localName !== saved.tag) continue
    const bbox = renderedBox(element)
    if (!bbox) continue
    let attrs: Record<string, string> | undefined
    if (saved.attrs) {
      for (const key of identifyingAttributes) {
        if (!saved.attrs[key]) continue
        const value = element.getAttribute(key)
        if (value !== null) (attrs ??= {})[key] = value.slice(0, 2000)
      }
    }
    yield { element, attrs, text: useText ? locateText(element) : undefined, bbox }
  }
}

ipcRenderer.on('picker:clear-location', clearLocation)
ipcRenderer.on('picker:locate', (_, value: unknown) => {
  clearLocation()
  const request = locateRequestSchema.safeParse(value)
  if (!request.success) return
  const { id, url, element: saved, sensitivePaths } = request.data
  const sensitive = isSensitive(location.href, sensitivePaths)
  const reply = (match: z.infer<typeof locateResultSchema>['match']) =>
    ipcRenderer.sendToHost('picker:located', { id, match, sensitive })
  if (!sameLocatePage(location.href, url)) { reply('wrong-page'); return }
  if (picking || locked || hintOverlay) { reply('busy'); return }
  let exact: Element | undefined
  try {
    const matches = document.querySelectorAll(saved.selector)
    if (matches.length === 1 && matches[0].localName === saved.tag) exact = matches[0]
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'SyntaxError') throw error
  }
  if (exact && !renderedBox(exact)) exact = undefined
  const element = exact ?? fallbackMatch(saved, { width: innerWidth, height: innerHeight },
    locateCandidates(saved, !sensitive && !!saved.text), sensitive)?.element
  if (!element) { reply('not-found'); return }
  const match = exact ? selectorConfidence(saved.text, () => locateText(element), sensitive) : 'likely'
  element.scrollIntoView({ block: 'center', behavior: 'instant' })
  locationTracking = new AbortController()
  const { signal } = locationTracking
  const follow = (): void => {
    if (element.isConnected) highlight(element)
    else clearLocation()
  }
  window.addEventListener('scroll', follow, { capture: true, passive: true, signal })
  window.addEventListener('resize', follow, { signal })
  follow()
  reply(match)
})

function capture(element: Element): Selection {
  const rect = element.getBoundingClientRect()
  const selection: Selection = {
    url: location.href, title: document.title.slice(0, 1000), selector: selector(element), tag: element.localName,
    bbox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    viewport: { width: innerWidth, height: innerHeight }, timestamp: new Date().toISOString()
  }
  if (isSensitive(selection.url, sensitivePaths)) return minimalSelection(selection)
  const attrs: Record<string, string> = {}
  for (const key of identifyingAttributes) {
    const value = element.getAttribute(key)
    if (value !== null) attrs[key] = value.slice(0, 2000)
  }
  const clone = element.cloneNode(true) as Element
  clone.querySelectorAll('input, textarea, select, option, script, style').forEach(node => node.remove())
  const text = element.matches('input, textarea, select, option, script, style') ? '' : (clone.textContent || '').trim().slice(0, 2000)
  return { ...selection, text, attrs }
}

function beginCapture(element: Element): void {
  try {
    highlight(element)
    const selection = capture(element)
    noteTarget = element
    locked = true
    // The host captures after Chromium has painted the frozen outline.
    requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.sendToHost('picker:selection', selection)))
  } catch { clear(); ipcRenderer.sendToHost('picker:error', 'Could not capture this element. Try a different element.') }
}

function visiblePoint(element: Element): { x: number; y: number } | undefined {
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return
  const rect = element.getBoundingClientRect()
  const left = Math.max(0, rect.left), top = Math.max(0, rect.top)
  const right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom)
  if (right - left < 8 || bottom - top < 8) return
  const x = (left + right) / 2, y = (top + bottom) / 2
  if (element.contains(document.elementFromPoint(x, y))) return { x, y }
}

function placeHint(badge: HTMLSpanElement, x: number, y: number): void {
  badge.style.left = `${x}px`
  badge.style.top = `${y}px`
}

ipcRenderer.on('picker:hints', (_, active: boolean, paths: string[] = defaultSensitivePaths) => {
  if (!active) { clearHints(); return }
  if (locked) return
  clear()
  sensitivePaths = paths
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.setAttribute('data-lookover-hints', '')
  Object.assign(host.style, { position: 'fixed', inset: '0', zIndex: '2147483647', pointerEvents: 'none' })
  const shadow = host.attachShadow({ mode: 'closed' })
  const elements = document.querySelectorAll('a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], h1, h2, h3, h4, h5, h6, p, img, td, th')
  const positions: { x: number; y: number }[] = []
  for (const element of elements) {
    const point = visiblePoint(element)
    if (!point) continue
    const x = Math.max(12, Math.min(innerWidth - 12, point.x))
    const y = Math.max(10, Math.min(innerHeight - 10, point.y))
    if (positions.some(point => Math.abs(point.x - x) < 22 && Math.abs(point.y - y) < 20)) continue
    const letter = hintLetters[hintElements.size]
    const badge = document.createElement('span')
    badge.textContent = letter
    Object.assign(badge.style, {
      position: 'fixed', transform: 'translate(-50%, -50%)',
      minWidth: '20px', padding: '2px 4px', borderRadius: '4px', boxSizing: 'border-box', textAlign: 'center',
      background: '#ffe48a', color: '#201a0b', border: '1px solid #876920', font: '700 13px/14px monospace'
    })
    placeHint(badge, x, y)
    shadow.append(badge)
    positions.push({ x, y })
    hintElements.set(letter, { element, badge })
    if (hintElements.size === hintLetters.length) break
  }
  if (!hintElements.size) { ipcRenderer.sendToHost('picker:hints-ended'); return }
  hintOverlay = host
  document.documentElement.append(host)
})

ipcRenderer.on('picker:hint-letter', (_, letter: string) => {
  const hint = hintElements.get(letter)
  if (!hint || hint.badge.hidden || !hint.element.isConnected || !visiblePoint(hint.element)) return
  clearHints()
  beginCapture(hint.element)
})

function moveHints(): void {
  if (!hintOverlay || hintFrame) return
  hintFrame = requestAnimationFrame(() => {
    hintFrame = 0
    for (const { element, badge } of hintElements.values()) {
      const point = element.isConnected ? visiblePoint(element) : undefined
      badge.hidden = !point
      if (point) placeHint(badge, Math.max(12, Math.min(innerWidth - 12, point.x)), Math.max(10, Math.min(innerHeight - 10, point.y)))
    }
  })
}
window.addEventListener('scroll', moveHints, { capture: true, passive: true })
window.addEventListener('resize', moveHints)
ipcRenderer.on('picker:set', (_, active: boolean, paths: string[] = defaultSensitivePaths) => {
  clear()
  sensitivePaths = paths
  picking = active
  if (active) {
    shield = document.createElement('div')
    shield.setAttribute('aria-hidden', 'true')
    Object.assign(shield.style, { position: 'fixed', inset: '0', zIndex: '2147483646', cursor: 'crosshair' })
    document.documentElement.append(shield)
  }
})
ipcRenderer.on('picker:clear', (_, noteId?: string) => {
  const target = noteTarget
  clear()
  if (!noteId || !target) return
  // Track the same live element, without searching the page again or reading its content.
  noteTracking = new AbortController()
  const { signal } = noteTracking
  let previous: DOMRect | undefined
  const reportAnchor = (): void => {
    if (!target.isConnected) return
    const rect = target.getBoundingClientRect()
    if (previous && rect.x === previous.x && rect.y === previous.y &&
        rect.width === previous.width && rect.height === previous.height) return
    previous = rect
    ipcRenderer.sendToHost('picker:anchor', noteId, rect.x, rect.y, rect.width, rect.height)
  }
  window.addEventListener('resize', reportAnchor, { signal })
  window.addEventListener('scroll', reportAnchor, { capture: true, signal })
  reportAnchor()
})
function pickTarget(event: Event): Element | undefined {
  if (!(event instanceof MouseEvent)) return undefined
  return document.elementsFromPoint(event.clientX, event.clientY).find(element => element !== shield && element !== outline)
}
window.addEventListener('pointermove', event => {
  if (!picking || locked) return
  const element = pickTarget(event)
  if (element) highlight(element)
}, true)
for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu']) {
  window.addEventListener(type, event => {
    if (type === 'click') clearLocation()
    if (!picking && !locked) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (locked) return
    const element = pickTarget(event)
    if (type === 'click' && element) beginCapture(element)
  }, true)
}
for (const type of ['wheel', 'touchmove']) {
  window.addEventListener(type, event => {
    if (!locked) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }, { capture: true, passive: false })
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') clearLocation()
  if (!picking) return
  if (locked) { event.preventDefault(); event.stopImmediatePropagation(); return }
  if (event.key === 'Escape') { clear(); ipcRenderer.sendToHost('picker:cancel'); return }
  if (['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopImmediatePropagation() }
}, true)
