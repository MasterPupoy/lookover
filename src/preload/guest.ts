import { ipcRenderer } from 'electron'
import { buildSelector, defaultSensitivePaths, isSensitive, minimalSelection } from '../shared/logic'
import type { SelectorPart } from '../shared/logic'
import type { Selection } from '../shared/model'

let picking = false
let locked = false
let outline: HTMLDivElement | null = null
let shield: HTMLDivElement | null = null
let sensitivePaths = defaultSensitivePaths
let noteTarget: Element | undefined
let noteTracking: AbortController | undefined
function clear(): void {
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
function capture(element: Element): Selection {
  const rect = element.getBoundingClientRect()
  const selection: Selection = {
    url: location.href, title: document.title.slice(0, 1000), selector: selector(element), tag: element.localName,
    bbox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    viewport: { width: innerWidth, height: innerHeight }, timestamp: new Date().toISOString()
  }
  if (isSensitive(selection.url, sensitivePaths)) return minimalSelection(selection)
  const attrs: Record<string, string> = {}
  for (const key of ['id', 'data-testid', 'aria-label', 'name', 'role', 'href']) {
    const value = element.getAttribute(key)
    if (value !== null) attrs[key] = value.slice(0, 2000)
  }
  const clone = element.cloneNode(true) as Element
  clone.querySelectorAll('input, textarea, select, option, script, style').forEach(node => node.remove())
  const text = element.matches('input, textarea, select, option, script, style') ? '' : (clone.textContent || '').trim().slice(0, 2000)
  return { ...selection, text, attrs }
}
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
    if (!picking) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (locked) return
    const element = pickTarget(event)
    if (type === 'click' && !locked && element) {
      try {
        highlight(element)
        const selection = capture(element)
        noteTarget = element
        locked = true
        // The host captures after Chromium has painted the frozen outline.
        requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.sendToHost('picker:selection', selection)))
      } catch { clear(); ipcRenderer.sendToHost('picker:error', 'Could not capture this element. Try a different element.') }
    }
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
  if (!picking) return
  if (locked) { event.preventDefault(); event.stopImmediatePropagation(); return }
  if (event.key === 'Escape') { clear(); ipcRenderer.sendToHost('picker:cancel'); return }
  if (['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopImmediatePropagation() }
}, true)
