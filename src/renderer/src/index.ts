import './style.css'
import { chromeShortcuts, roleColours, type AppState, type Box, type ChromeState, type Finding, type FindingFilter, type LayoutPreset, type Pane, type ReviewAPI, type RoleColour, type Selection } from '../../shared/model'
import { findingsToSend, matchesFinding, nextRoleColour, pageUrl } from '../../shared/logic'
import { placeInlineNote } from './inline-note'

declare global { interface Window { review: ReviewAPI } }
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T
const api = window.review
let state: AppState
let guestPreload: string
let editingPane: string | null = null
let editingFinding: string | null = null
let inlineNote: { id: string; paneId: string; bbox: Box } | null = null
let zenFindingsOpen = false
let actions = Promise.resolve()
let sending = false
const selected = new Set<string>()
interface PaneView {
  element: HTMLElement
  webview: Electron.WebviewTag
  label: HTMLElement
  context: HTMLElement
  menuContext: HTMLElement
  menu: HTMLElement
  menuToggle: HTMLButtonElement
  url: HTMLInputElement
  width: HTMLSelectElement
  pick: HTMLButtonElement
  hiddenWidth: number
  hiddenHeight: number
}
const views = new Map<string, PaneView>()
let resize: { leftId: string; rightId: string; left: number; right: number } | null = null
document.body.classList.toggle('mac', /Mac/i.test(navigator.platform))
const colourNames = ['Blue', 'Orange', 'Purple', 'Green', 'Pink', 'Yellow']
for (const [index, colour] of roleColours.entries()) {
  $<HTMLSelectElement>('pane-colour').add(new Option(colourNames[index], colour))
}
function closeMenus(): void {
  for (const menu of document.querySelectorAll<HTMLElement>('.popup-menu:popover-open')) menu.hidePopover()
}
function positionMenu(menu: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect()
  const above = rect.top > innerHeight / 2
  menu.style.top = `${above ? rect.top - 4 : rect.bottom + 4}px`
  menu.style.transform = above ? 'translateY(-100%)' : ''
  menu.style.maxHeight = `${above ? rect.top - 10 : innerHeight - rect.bottom - 10}px`
  menu.style.left = `${Math.max(6, Math.min(rect.right - 240, window.innerWidth - 246))}px`
}
function status(message: string, error = false): void {
  $('status').textContent = message
  $('status').title = message
  $('status').classList.toggle('error', error)
  $('zen-status').textContent = error ? message : ''
  $('zen-status').title = error ? message : ''
  $('zen-status').hidden = !error
}
async function run(action: () => Promise<void>): Promise<void> {
  try { await action() } catch (error) { status(error instanceof Error ? error.message : 'Operation failed.', true) }
}
// Read the current state when an action starts, not when it was queued.
function act(action: () => Promise<void>): void {
  actions = actions.then(() => run(action))
}
function button(label: string, action: () => void, title?: string): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.textContent = label
  if (title) element.setAttribute('aria-label', title)
  element.addEventListener('click', action)
  return element
}
function applyState(next: AppState): void {
  if (state && next.revision < state.revision) return
  state = next
  for (const id of selected) if (!state.findings.some(finding => finding.id === id)) selected.delete(id)
  if (inlineNote && !state.findings.some(finding => finding.id === inlineNote?.id)) closeInlineNote()
  renderChrome()
  renderPanes()
  renderPaneFilter()
  renderQueue()
  positionInlineNote()
}
function updatePane(id: string, patch: Partial<Pane>): void {
  act(async () => {
    if (!state.panes.some(pane => pane.id === id)) throw new Error('This pane has been removed.')
    applyState(await api.savePanes(state.panes.map(pane => pane.id === id ? { ...pane, ...patch } : pane), state.revision))
  })
}
function openPane(pane?: Pane): void {
  editingPane = pane?.id || null
  closeMenus()
  $('pane-heading').textContent = pane ? 'Edit pane' : 'Add pane'
  $<HTMLInputElement>('pane-label').value = pane?.label || ''
  $<HTMLInputElement>('pane-url').value = pane?.startUrl || ''
  $<HTMLTextAreaElement>('pane-context').value = pane?.context || ''
  $<HTMLSelectElement>('pane-colour').value = pane?.colour ?? nextRoleColour(state.panes.map(item => item.colour))
  $<HTMLDialogElement>('pane-dialog').showModal()
  $<HTMLInputElement>('pane-label').focus()
}
function findingLabel(finding: Finding): string {
  return state.panes.find(pane => pane.id === finding.paneId)?.label ?? finding.paneSnapshot?.label ?? finding.role ?? 'General'
}
function openNote(finding: Finding): void {
  editingFinding = finding.id
  $('note-context').textContent = finding.kind === 'general'
    ? `${findingLabel(finding)} · General note`
    : `${findingLabel(finding)} · ${finding.tag} · ${finding.screenshot.startsWith('skipped:') ? finding.screenshot : 'Screenshot captured'}`
  $('note-hint').textContent = finding.kind === 'general'
    ? 'No URL, selector or screenshot. Closing keeps the finding in the queue.'
    : 'Element context and screenshot are already saved. Closing keeps the finding in the queue.'
  $<HTMLTextAreaElement>('note-text').value = finding.note
  $<HTMLDialogElement>('note-dialog').showModal()
  $<HTMLTextAreaElement>('note-text').focus()
}
function closeInlineNote(): void {
  const view = inlineNote ? views.get(inlineNote.paneId) : undefined
  inlineNote = null
  if ($('inline-note').matches(':popover-open')) $('inline-note').hidePopover()
  if (view?.webview.isConnected) {
    void view.webview.send('picker:clear').catch(() => {}) // The guest may be navigating away.
    if (!view.element.inert) view.pick.focus({ preventScroll: true })
  }
}
function positionInlineNote(): void {
  if (!inlineNote) return
  const view = views.get(inlineNote.paneId)
  if (!view || view.element.inert) { closeInlineNote(); return }
  const { webview } = view
  const rect = webview.getBoundingClientRect()
  const x = rect.left + webview.clientLeft
  const y = rect.top + webview.clientTop
  const workspace = $('workspace')
  const clip = workspace.getBoundingClientRect()
  const left = Math.max(clip.left, x)
  const top = Math.max(clip.top, y)
  const bounds = {
    x: left, y: top,
    width: Math.min(clip.left + workspace.clientWidth, x + webview.clientWidth) - left,
    height: Math.min(clip.top + workspace.clientHeight, y + webview.clientHeight) - top
  }
  if (bounds.width <= 12 || bounds.height <= 12) { closeInlineNote(); return }
  const overlay = $('inline-note')
  overlay.style.width = `${Math.min(320, bounds.width - 12)}px`
  overlay.style.maxHeight = `${bounds.height - 12}px`
  const { bbox } = inlineNote
  const anchor = { ...bbox, x: x + bbox.x, y: y + bbox.y }
  const position = placeInlineNote(anchor, bounds, { width: overlay.offsetWidth, height: overlay.offsetHeight })
  overlay.style.left = `${position.x}px`
  overlay.style.top = `${position.y}px`
}
function openInlineNote(finding: Finding): void {
  if (finding.kind !== 'element') return
  if (inlineNote) {
    $<HTMLTextAreaElement>('inline-note-text').focus()
    return
  }
  inlineNote = { id: finding.id, paneId: finding.paneId, bbox: finding.bbox }
  const overlay = $('inline-note')
  overlay.dataset.findingId = finding.id
  overlay.dataset.paneId = finding.paneId
  $('inline-note-heading').textContent = `${findingLabel(finding)} · ${finding.tag}`
  $('inline-note-error').textContent = ''
  $<HTMLTextAreaElement>('inline-note-text').value = finding.note
  if (!overlay.matches(':popover-open')) overlay.showPopover()
  positionInlineNote()
  $<HTMLTextAreaElement>('inline-note-text').focus({ preventScroll: true })
}
const noteResize = new ResizeObserver(positionInlineNote)
noteResize.observe($('workspace'))
noteResize.observe($('inline-note'))
document.addEventListener('scroll', positionInlineNote, true)
window.addEventListener('resize', positionInlineNote)
function renderChrome(): void {
  const { zen, topBarHidden, toolbarsHidden, keyboardShortcuts } = state.chrome
  if (document.body.classList.contains('zen') !== zen || topBarHidden || toolbarsHidden) closeMenus()
  if (!zen) zenFindingsOpen = false
  document.body.classList.toggle('zen', zen)
  document.body.classList.toggle('toolbars-hidden', toolbarsHidden)
  $('app-header').hidden = zen || topBarHidden
  $('restore-topbar').hidden = zen || !topBarHidden
  $('zen-findings').hidden = !zen
  renderFindingsChrome()
  $('toggle-keyboard-shortcuts').setAttribute('aria-pressed', String(keyboardShortcuts))
  $('keyboard-shortcut-state').textContent = keyboardShortcuts ? 'On' : 'Off'
  for (const [id, chord] of [
    ['toggle-toolbars', 'B'], ['toggle-findings', 'F'], ['toggle-topbar', 'T'],
    ['restore-topbar', 'T'], ['toggle-zen', 'Enter'], ['exit-zen', 'Enter']
  ]) {
    if (keyboardShortcuts) $(id).title = `Cmd/Ctrl+Shift+${chord}`
    else $(id).removeAttribute('title')
  }
  for (const [id, key, label] of [
    ['toggle-findings', 'sidebarHidden', 'findings'],
    ['toggle-topbar', 'topBarHidden', 'top bar'],
    ['toggle-toolbars', 'toolbarsHidden', 'pane toolbars']
  ] as const) {
    const action = `${state.chrome[key] ? 'Show' : 'Hide'} ${label}`
    if (id === 'toggle-topbar') $(id).textContent = action
    $(id).setAttribute('aria-label', action)
    $(id).setAttribute('aria-pressed', String(!state.chrome[key]))
  }
}
function renderFindingsChrome(): void {
  const { zen, sidebarHidden } = state.chrome
  $('findings-sidebar').hidden = zen ? !zenFindingsOpen : sidebarHidden
  $('findings-collapsed').hidden = zen || !sidebarHidden
  $('zen-open-findings').setAttribute('aria-expanded', String(zenFindingsOpen))
  $('collapse-findings').setAttribute('aria-label', zen ? 'Close findings' : 'Collapse findings')
  $('collapse-findings').title = zen ? 'Close findings' : 'Collapse findings'
}
function showZenFindings(open: boolean): void {
  zenFindingsOpen = open
  renderFindingsChrome()
  $(open ? 'filter-search' : 'zen-open-findings').focus()
}
function toggleChrome(key: keyof ChromeState): void {
  act(async () => { applyState(await api.saveChrome({ ...state.chrome, [key]: !state.chrome[key] })) })
}
function createPane(pane: Pane): PaneView {
  const element = document.createElement('article')
  element.className = 'pane'
  element.dataset.paneId = pane.id
  const toolbar = document.createElement('form')
  toolbar.className = 'pane-toolbar zen-pill'
  const dot = document.createElement('span')
  dot.className = 'role-dot'
  dot.setAttribute('aria-hidden', 'true')
  const label = document.createElement('h2')
  label.className = 'pane-label'
  const context = document.createElement('p')
  context.className = 'pane-context'
  const menu = document.createElement('div')
  menu.className = 'popup-menu pane-menu'
  menu.popover = 'auto'
  menu.id = `pane-menu-${pane.id}`
  const menuContext = document.createElement('p')
  menuContext.className = 'menu-context'
  const webview = document.createElement('webview') as Electron.WebviewTag
  let ready = false
  let pageGeneration = 0
  const resetPicker = (): void => {
    pick.setAttribute('aria-pressed', 'false')
    pick.textContent = 'Pick'
    pick.setAttribute('aria-label', 'Pick element')
  }
  const pick = button('Pick', () => void run(async () => {
    if (inlineNote) { $<HTMLTextAreaElement>('inline-note-text').focus(); status('Save or dismiss the current note before picking again.'); return }
    const active = pick.getAttribute('aria-pressed') !== 'true'
    webview.send('picker:set', active, state.sensitivePaths)
    pick.setAttribute('aria-pressed', String(active))
    pick.textContent = active ? 'Cancel' : 'Pick'
    pick.setAttribute('aria-label', active ? 'Cancel picking' : 'Pick element')
    status(active ? `Picking in ${label.textContent} · click an element · Escape cancels. Page clicks are blocked while picking.` : 'Pick mode off.')
  }), 'Pick element')
  pick.className = 'pick'
  pick.setAttribute('aria-pressed', 'false')
  pick.disabled = true
  const width = document.createElement('select')
  width.setAttribute('aria-label', 'Viewport width')
  width.title = 'Viewport width'
  for (const [value, text] of [['fill', 'Fill'], ['390', '390'], ['768', '768'], ['1280', '1280'], ['custom', 'Custom…']]) {
    width.add(new Option(text, value))
    if (value === 'custom') width.options[width.options.length - 1].disabled = true
  }
  width.addEventListener('change', () => {
    if (width.value !== 'custom') updatePane(pane.id, { width: width.value === 'fill' ? 'fill' : Number(width.value) })
  })
  const url = document.createElement('input')
  url.className = 'page-url'
  url.type = 'url'
  url.required = true
  url.setAttribute('aria-label', 'Page URL')
  url.value = pane.startUrl
  const back = button('←', () => void run(async () => { if (webview.canGoBack()) webview.goBack() }), 'Back')
  const forward = button('→', () => void run(async () => { if (webview.canGoForward()) webview.goForward() }), 'Forward')
  const reload = button('↻', () => void run(async () => { webview.reload() }), 'Reload')
  back.className = reload.className = 'nav-icon'
  forward.className = 'nav-icon pane-forward'
  const menuBack = button('Back', () => {
    menu.hidePopover()
    void run(async () => { if (webview.canGoBack()) webview.goBack() })
  })
  const menuReload = button('Reload', () => {
    menu.hidePopover()
    void run(async () => { webview.reload() })
  })
  menuBack.className = menuReload.className = 'menu-small-navigation'
  const menuForward = button('Forward', () => {
    menu.hidePopover()
    void run(async () => { if (webview.canGoForward()) webview.goForward() })
  })
  menuForward.className = 'menu-forward'
  const menuToggle = button('⋯', () => {
    positionMenu(menu, menuToggle)
    // Native popover activation preserves Escape dismissal and return focus.
  }, `Pane menu for ${pane.label}`)
  menuToggle.className = 'pane-menu-toggle'
  menuToggle.setAttribute('aria-controls', menu.id)
  menuToggle.setAttribute('popovertarget', menu.id)
  menuToggle.setAttribute('aria-expanded', 'false')
  menu.addEventListener('toggle', () => menuToggle.setAttribute('aria-expanded', String(menu.matches(':popover-open'))))
  menu.append(menuContext, menuBack, menuForward, menuReload,
    button('Edit', () => openPane(state.panes.find(item => item.id === pane.id))),
    button('Hide', () => { menu.hidePopover(); updatePane(pane.id, { hidden: true }) }),
    button('Remove', () => {
      menu.hidePopover()
      act(async () => {
        const current = state.panes.find(item => item.id === pane.id)
        if (!current || !confirm(`Remove the ${current.label} pane? Existing findings and its saved session are kept.`)) return
        applyState(await api.savePanes(state.panes.filter(item => item.id !== pane.id), state.revision))
      })
    }))
  toolbar.append(dot, label, context, back, forward, reload, url, width, pick, menuToggle)
  toolbar.addEventListener('submit', event => {
    event.preventDefault()
    void run(async () => { await webview.loadURL(pageUrl(url.value)) })
  })
  webview.setAttribute('partition', `persist:${pane.session}`)
  webview.setAttribute('preload', guestPreload)
  webview.setAttribute('webpreferences', 'contextIsolation=yes,sandbox=yes,nodeIntegration=no')
  webview.setAttribute('allowpopups', '')
  webview.setAttribute('src', pane.startUrl)
  webview.addEventListener('dom-ready', () => void run(async () => {
    ready = false
    pick.disabled = true
    resetPicker()
    await api.associateGuest(pane.id, webview.getWebContentsId())
    ready = true
    pick.disabled = false
  }))
  webview.addEventListener('did-start-navigation', event => {
    if (event.isMainFrame) {
      pageGeneration++
      if (inlineNote?.paneId === pane.id) closeInlineNote()
    }
    if (event.isMainFrame && !event.isInPlace) { ready = false; pick.disabled = true; resetPicker() }
  })
  const navigated = (): void => {
    url.value = webview.getURL()
    back.disabled = menuBack.disabled = !webview.canGoBack()
    forward.disabled = menuForward.disabled = !webview.canGoForward()
    resetPicker()
  }
  webview.addEventListener('did-navigate', navigated)
  webview.addEventListener('did-navigate-in-page', () => {
    webview.send('picker:clear')
    navigated()
  })
  webview.addEventListener('did-fail-load', event => {
    if (event.errorCode !== -3 && event.isMainFrame) status(`Could not load ${label.textContent}: ${event.errorDescription}`, true)
  })
  webview.addEventListener('ipc-message', event => {
    if (event.channel === 'picker:cancel') { resetPicker(); status('Pick mode cancelled.'); return }
    if (event.channel === 'picker:error') { resetPicker(); status('Could not capture this element.', true); return }
    if (event.channel === 'picker:anchor') {
      const [id, x, y, width, height] = event.args
      if (!inlineNote || inlineNote.paneId !== pane.id || inlineNote.id !== id ||
          ![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) return
      inlineNote.bbox = { x, y, width, height }
      positionInlineNote()
      return
    }
    if (event.channel !== 'picker:selection') return
    pick.disabled = true
    const capturedPage = pageGeneration
    act(async () => {
      let noteId: string | undefined
      try {
        const previousIds = new Set(state.findings.map(finding => finding.id))
        const next = await api.capture(pane.id, webview.getWebContentsId(), event.args[0] as Selection)
        applyState(next)
        const finding = next.findings.find(item => !previousIds.has(item.id) && item.paneId === pane.id)
        if (finding && capturedPage === pageGeneration) {
          openInlineNote(finding)
          if (inlineNote?.id === finding.id) noteId = finding.id
        }
        status(noteId ? 'Finding captured. Add a note beside the element, or keep it without a note.' : 'Finding captured.')
      } finally {
        if (views.has(pane.id)) {
          webview.send('picker:clear', noteId)
          resetPicker()
          pick.disabled = !ready
        }
      }
    })
  })
  element.append(toolbar, menu, webview)
  const view = { element, webview, label, context, menuContext, menu, menuToggle, url, width, pick, hiddenWidth: 0, hiddenHeight: 0 }
  views.set(pane.id, view)
  // Never move an existing article/webview: flex order handles link-pane insertion.
  $('workspace').append(element)
  noteResize.observe(webview)
  return view
}
function setViewportWidth(view: PaneView, width: Pane['width']): void {
  view.element.style.flex = width === 'fill' ? '1 0 242px' : `0 0 ${width + 2}px`
  view.element.style.width = width === 'fill' ? '' : `${width + 2}px`
}
function focusTarget(): string | undefined {
  if (state.layout !== 'focus') return undefined
  return state.panes.find(pane => !pane.hidden && pane.id === state.focusPaneId)?.id
    ?? state.panes.find(pane => !pane.hidden)?.id
}
function saveLayout(layout: LayoutPreset, focusId?: string): void {
  act(async () => {
    try { applyState(await api.saveLayout(layout, focusId ?? state.focusPaneId)) }
    catch (error) {
      $<HTMLSelectElement>('layout-preset').value = state.layout
      throw error
    }
  })
}
function renderPanes(): void {
  for (const [id, view] of views) {
    if (!state.panes.some(pane => pane.id === id)) { noteResize.unobserve(view.webview); view.element.remove(); views.delete(id) }
  }
  $('empty').hidden = state.panes.length > 0
  const columns = state.layout === 'columns'
  const focused = focusTarget()
  document.body.dataset.layout = state.layout
  $<HTMLSelectElement>('layout-preset').value = state.layout
  $<HTMLButtonElement>('add-pane').disabled = state.panes.length >= 16
  const focusedChip = (document.activeElement as HTMLElement | null)?.dataset.paneChip
  const focusStrip = $('focus-strip')
  focusStrip.hidden = state.layout !== 'focus' || !$('app-header').hidden
  focusStrip.replaceChildren()
  const chips = $('pane-chips')
  chips.replaceChildren()
  const paneChips = focusStrip.hidden ? chips : focusStrip
  for (const [index, pane] of state.panes.entries()) {
    const view = views.get(pane.id) ?? createPane(pane)
    const parked = pane.hidden || (state.layout === 'focus' && pane.id !== focused)
    const wasHidden = view.element.classList.contains('minimized')
    if (parked && !wasHidden) {
      view.hiddenWidth = Math.round(view.webview.getBoundingClientRect().width) || (typeof pane.width === 'number' ? pane.width : 390)
      view.hiddenHeight = view.element.getBoundingClientRect().height || Math.max(240, $('workspace').clientHeight)
    }
    view.label.textContent = pane.label
    view.label.title = pane.label
    view.element.style.setProperty('--role-colour', pane.colour)
    view.menuToggle.setAttribute('aria-label', `Pane menu for ${pane.label}`)
    view.menuContext.textContent = pane.context || 'No pane context.'
    view.context.title = pane.context
    view.context.textContent = pane.context
    view.context.hidden = !pane.context
    view.element.style.order = String(index * 2)
    view.element.classList.toggle('minimized', parked)
    view.element.inert = parked
    if (parked) {
      view.menu.hidePopover()
      view.element.setAttribute('aria-hidden', 'true')
      view.element.style.height = `${view.hiddenHeight}px`
      setViewportWidth(view, view.hiddenWidth)
    } else {
      view.element.removeAttribute('aria-hidden')
      view.element.style.height = ''
      const draggingWidth = resize?.leftId === pane.id ? resize.left : resize?.rightId === pane.id ? resize.right : pane.width
      setViewportWidth(view, columns ? draggingWidth : 'fill')
    }
    const custom = typeof pane.width === 'number' && ![390, 768, 1280].includes(pane.width)
    view.width.options[4].textContent = custom ? `${pane.width} · Custom` : 'Custom…'
    view.width.value = columns ? (custom ? 'custom' : String(pane.width)) : 'fill'
    view.width.disabled = !columns
    view.width.title = columns ? 'Viewport width' : 'Viewport widths apply in Columns layout'
    const chip = button('', () => {
      if (pane.hidden) updatePane(pane.id, { hidden: false })
      else if (state.layout === 'focus') saveLayout('focus', pane.id)
      else {
        view.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        if (state.chrome.toolbarsHidden && !state.chrome.zen) view.webview.focus()
        else view.menuToggle.focus({ preventScroll: true })
      }
    }, pane.hidden ? `Restore ${pane.label}` : `Focus ${pane.label}`)
    chip.className = `pane-chip${pane.hidden ? ' is-hidden' : ''}`
    chip.dataset.paneChip = pane.id
    if (pane.id === focused) chip.setAttribute('aria-current', 'true')
    chip.style.setProperty('--role-colour', pane.colour)
    chip.title = `${pane.label}${pane.hidden ? ' · hidden' : ''}${pane.context ? ` · ${pane.context}` : ''}`
    const dot = document.createElement('span')
    dot.className = 'role-dot'
    dot.setAttribute('aria-hidden', 'true')
    const chipLabel = document.createElement('span')
    chipLabel.className = 'chip-label'
    chipLabel.textContent = `${pane.label}${pane.hidden ? ' · hidden' : ''}`
    chip.append(dot, chipLabel)
    paneChips.append(chip)
    if (pane.id === focusedChip) chip.focus({ preventScroll: true })
  }
  if (!resize) renderGaps()
}
function persistResize(leftId: string, rightId: string, left: number, right: number): void {
  act(async () => {
    try {
      applyState(await api.savePanes(state.panes.map(pane =>
        pane.id === leftId ? { ...pane, width: left } : pane.id === rightId ? { ...pane, width: right } : pane), state.revision))
      status(`Viewport widths saved: ${left}px and ${right}px.`)
    } catch (error) {
      renderPanes()
      throw error
    }
  })
}
function resizedWidths(left: number, right: number, delta: number): [number, number] {
  const change = Math.max(Math.max(240 - left, right - 3840), Math.min(Math.min(3840 - left, right - 240), Math.round(delta)))
  return [left + change, right - change]
}
function renderGaps(): void {
  const focusedGap = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.gapId : undefined
  for (const gap of document.querySelectorAll('.pane-gap')) gap.remove()
  if (state.layout !== 'columns') return
  const visible = state.panes.filter(pane => !pane.hidden)
  for (let index = 0; index < visible.length - 1; index++) {
    const leftPane = visible[index]
    const rightPane = visible[index + 1]
    const gap = document.createElement('div')
    gap.className = 'pane-gap'
    gap.tabIndex = 0
    gap.style.order = String(state.panes.indexOf(leftPane) * 2 + 1)
    gap.dataset.gapId = `${leftPane.id}:${rightPane.id}`
    gap.setAttribute('role', 'separator')
    gap.setAttribute('aria-orientation', 'vertical')
    gap.setAttribute('aria-label', `Resize ${leftPane.label} and ${rightPane.label}`)
    gap.setAttribute('aria-valuemin', '240')
    gap.setAttribute('aria-valuemax', '3840')
    gap.title = 'Drag to resize adjacent panes, or use Left/Right (Shift for 50px). Width presets are available in each pane.'
    const widths = (): [number, number] => [
      Math.round(views.get(leftPane.id)!.webview.getBoundingClientRect().width),
      Math.round(views.get(rightPane.id)!.webview.getBoundingClientRect().width)
    ]
    gap.setAttribute('aria-valuenow', String(widths()[0]))
    gap.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      const [left, right] = resizedWidths(...widths(), (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10))
      persistResize(leftPane.id, rightPane.id, left, right)
    })
    gap.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      event.preventDefault()
      const [startLeft, startRight] = widths()
      const startX = event.clientX
      resize = { leftId: leftPane.id, rightId: rightPane.id, left: startLeft, right: startRight }
      gap.setPointerCapture(event.pointerId)
      document.body.classList.add('resizing')
      const move = (moveEvent: PointerEvent): void => {
        if (moveEvent.pointerId !== event.pointerId || !resize) return
        const [left, right] = resizedWidths(startLeft, startRight, moveEvent.clientX - startX)
        resize.left = left
        resize.right = right
        setViewportWidth(views.get(leftPane.id)!, left)
        setViewportWidth(views.get(rightPane.id)!, right)
        gap.setAttribute('aria-valuenow', String(left))
      }
      const finish = (finishEvent: PointerEvent): void => {
        if (finishEvent.pointerId !== event.pointerId || !resize) return
        const result = resize
        resize = null
        document.body.classList.remove('resizing')
        gap.removeEventListener('pointermove', move)
        gap.removeEventListener('pointerup', finish)
        gap.removeEventListener('pointercancel', finish)
        if (gap.hasPointerCapture(event.pointerId)) gap.releasePointerCapture(event.pointerId)
        persistResize(result.leftId, result.rightId, result.left, result.right)
      }
      gap.addEventListener('pointermove', move)
      gap.addEventListener('pointerup', finish)
      gap.addEventListener('pointercancel', finish)
    })
    $('workspace').append(gap)
    if (gap.dataset.gapId === focusedGap) gap.focus()
  }
}
function filter(): FindingFilter {
  return {
    paneId: $<HTMLSelectElement>('filter-pane').value || undefined,
    archive: $<HTMLSelectElement>('filter-archive').value as FindingFilter['archive'],
    status: $<HTMLSelectElement>('filter-status').value as FindingFilter['status'],
    kind: $<HTMLSelectElement>('filter-kind').value as FindingFilter['kind'],
    query: $<HTMLInputElement>('filter-search').value
  }
}
function shownFindings(): Finding[] {
  const current = filter()
  return state.findings.filter(finding => matchesFinding(finding, current))
}
function renderPaneFilter(): void {
  const select = $<HTMLSelectElement>('filter-pane')
  const previous = select.value
  const labels = new Map(state.panes.map(pane => [pane.id, pane.label]))
  for (const finding of state.findings) {
    if (finding.paneId && !labels.has(finding.paneId)) labels.set(finding.paneId, `${findingLabel(finding)} (removed)`)
  }
  select.replaceChildren(new Option('All panes', ''))
  for (const [id, label] of labels) select.add(new Option(label, id))
  select.value = labels.has(previous) ? previous : ''
}
function renderBulk(): void {
  const unsent = findingsToSend(state.findings).length
  for (const id of ['count', 'count-collapsed', 'findings-toggle-count', 'zen-count']) $(id).textContent = String(unsent)
  $('selection-count').textContent = `${selected.size} selected`
  $('selection-count').title = 'Selection includes findings hidden by filters.'
  const sendCount = selected.size || unsent
  const hint = `${selected.size ? 'Send selected findings, including selected archived findings.' : 'Send all unsent active findings, including those hidden by filters. Archived findings need explicit selection.'} Writes Markdown and screenshots locally; does not contact an agent.`
  for (const [id, label] of [['copy-agent', 'Copy for agent'], ['copy-agent-collapsed', 'Copy for agent'], ['zen-copy', 'Copy for agent'], ['export', 'Export']]) {
    const control = $<HTMLButtonElement>(id)
    const name = `${label} (${sendCount})`
    if (id !== 'copy-agent-collapsed') control.textContent = name
    control.setAttribute('aria-label', name)
    control.title = hint
    control.disabled = sending || sendCount === 0
  }
  $<HTMLButtonElement>('clear-selection').disabled = selected.size === 0
  $<HTMLButtonElement>('select-shown').disabled = shownFindings().length === 0
  const archivable = state.findings.filter(finding => !finding.archivedAt && selected.has(finding.id)).length
  $<HTMLButtonElement>('archive-selection').disabled = archivable === 0
  $('archive-selection').textContent = 'Archive'
  $('archive-selection').title = `Archive selected active findings (${archivable})`
  $<HTMLButtonElement>('archive-all-sent').disabled = !state.findings.some(finding => finding.exportedAt && !finding.archivedAt)
}
function renderQueue(): void {
  renderBulk()
  $('queue').replaceChildren()
  const shown = shownFindings()
  if (!shown.length) {
    const empty = document.createElement('p')
    empty.className = 'hint'
    empty.textContent = state.findings.length ? 'No findings match these filters.' : 'No findings yet. Pick an element in a pane, or add a general note.'
    $('queue').append(empty)
  }
  for (const finding of [...shown].reverse()) {
    const card = document.createElement('article')
    card.className = 'finding'
    card.classList.toggle('selected', selected.has(finding.id))
    card.dataset.findingId = finding.id
    const heading = document.createElement('div')
    heading.className = 'finding-heading'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = selected.has(finding.id)
    checkbox.setAttribute('aria-label', `Select ${findingLabel(finding)} ${finding.kind === 'general' ? 'general note' : finding.tag} finding`)
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selected.add(finding.id)
      else selected.delete(finding.id)
      card.classList.toggle('selected', checkbox.checked)
      renderBulk()
    })
    const dot = document.createElement('span')
    dot.className = 'role-dot'
    dot.setAttribute('aria-hidden', 'true')
    dot.style.setProperty('--role-colour', state.panes.find(pane => pane.id === finding.paneId)?.colour ?? '#8493a8')
    const title = document.createElement('h3')
    title.textContent = findingLabel(finding)
    title.title = findingLabel(finding)
    const tag = document.createElement('span')
    tag.className = 'finding-tag'
    tag.textContent = finding.kind === 'general' ? 'note' : finding.tag
    const meta = document.createElement('span')
    meta.className = 'finding-status'
    meta.textContent = finding.exportedAt ? `Sent ${new Date(finding.exportedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not sent yet'
    meta.title = finding.exportedAt ? `Sent ${new Date(finding.exportedAt).toLocaleString()}` : 'Not sent yet'
    if (finding.archivedAt) {
      meta.append(document.createElement('br'), `Archived ${new Date(finding.archivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`)
      meta.title += ` · Archived ${new Date(finding.archivedAt).toLocaleString()}`
    }
    heading.append(checkbox, dot, title, tag, meta)
    const note = document.createElement('p')
    note.textContent = finding.note || 'No note yet'
    card.append(heading, note)
    if (finding.kind === 'element') {
      const context = document.createElement('p')
      context.className = 'context'
      context.textContent = `${finding.url} · ${finding.selector}`
      context.title = `${finding.url}\n${finding.selector}`
      card.append(context)
      if (finding.screenshot.startsWith('skipped:')) {
        const skipped = document.createElement('p')
        skipped.className = 'hint'
        skipped.textContent = 'Screenshot skipped: sensitive path.'
        card.append(skipped)
      } else {
        const src = `review-capture://capture/${finding.screenshot}`
        const thumbnail = button('', () => {
          $<HTMLImageElement>('screenshot-full').src = src
          $<HTMLDialogElement>('screenshot-dialog').showModal()
        }, `View screenshot for ${findingLabel(finding)} ${finding.tag}`)
        thumbnail.className = 'thumbnail'
        const image = document.createElement('img')
        image.src = src
        image.alt = 'Captured pane with selected element outlined'
        image.loading = 'lazy'
        image.addEventListener('error', () => {
          image.alt = 'Screenshot unavailable'
          status('Could not load a captured screenshot. The finding is still saved.', true)
        })
        thumbnail.append(image)
        card.append(thumbnail)
      }
    }
    if (finding.kind === 'general') {
      const context = document.createElement('p')
      context.className = 'context'
      context.textContent = 'No page or element'
      card.append(context)
    }
    const controls = document.createElement('div')
    controls.className = 'finding-actions'
    controls.append(button('Copy', () => act(async () => { await api.copyFinding(finding.id); status('Finding copied. Its sent status is unchanged.') })))
    if (!finding.archivedAt) controls.append(button('Archive', () => archive([finding.id])))
    if (finding.archivedAt) controls.append(
      button('Restore', () => act(async () => {
        const next = await api.restoreFindings([finding.id])
        selected.clear()
        applyState(next)
        status('Finding restored to the active list.')
      })),
      button('Delete permanently', () => act(async () => {
        if (!confirm('Permanently delete this finding and its capture PNG, if any? Existing export folders will be kept.')) return
        try {
          applyState(await api.deleteArchivedFindings([finding.id]))
          status('Finding permanently deleted. Export folders were kept.')
        } catch (error) {
          applyState((await api.load()).state)
          throw error
        }
      })))
    if (!finding.exportedAt && !finding.archivedAt) controls.append(
      button('Edit note', () => openNote(finding)),
      button('Delete', () => act(async () => { applyState(await api.deleteFinding(finding.id)); status('Finding deleted.') })))
    card.append(controls)
    $('queue').append(card)
  }
  $('export-result').hidden = !state.lastExport
  $('export-path').textContent = state.lastExport
  $('export-path').title = state.lastExport ?? ''
}
function archive(ids?: string[]): void {
  act(async () => {
    const next = ids ? await api.archiveFindings(ids) : await api.archiveAllSent()
    selected.clear()
    applyState(next)
    status('Findings archived. Screenshots and export folders were kept.')
  })
}
function send(kind: 'copy' | 'export'): void {
  if (sending) return
  const ids = selected.size ? [...selected] : undefined
  sending = true
  renderBulk()
  act(async () => {
    try {
      const next = kind === 'copy' ? await api.copyForAgent(ids) : await api.exportBatch(ids)
      selected.clear()
      applyState(next)
      status(kind === 'copy' ? 'Copied for agent. Markdown and screenshots are saved in the export folder; findings marked sent.' : 'Batch exported. Markdown, JSON and PNGs are saved; findings marked sent.')
    } finally { sending = false; renderBulk() }
  })
}
$('add-pane').addEventListener('click', () => openPane())
$('first-pane').addEventListener('click', () => openPane())
$('layout-preset').addEventListener('change', event => saveLayout((event.currentTarget as HTMLSelectElement).value as LayoutPreset))
for (const close of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
  close.addEventListener('click', () => $<HTMLDialogElement>(close.dataset.close!).close())
}
$('toggle-findings').addEventListener('click', () => toggleChrome('sidebarHidden'))
$('toggle-topbar').addEventListener('click', () => toggleChrome('topBarHidden'))
$('toggle-toolbars').addEventListener('click', () => toggleChrome('toolbarsHidden'))
$('restore-topbar').addEventListener('click', () => toggleChrome('topBarHidden'))
$('collapse-findings').addEventListener('click', () => {
  if (state.chrome.zen) showZenFindings(false)
  else toggleChrome('sidebarHidden')
})
for (const id of ['toggle-zen', 'exit-zen']) $(id).addEventListener('click', () => { closeMenus(); toggleChrome('zen') })
$('toggle-keyboard-shortcuts').addEventListener('click', () => toggleChrome('keyboardShortcuts'))
$('zen-open-findings').addEventListener('click', () => showZenFindings(!zenFindingsOpen))
$('expand-findings').addEventListener('click', () => toggleChrome('sidebarHidden'))
$('app-menu').addEventListener('beforetoggle', event => {
  if ((event as ToggleEvent).newState === 'open') positionMenu($('app-menu'), $('app-more'))
})
$('app-menu').addEventListener('toggle', () => $('app-more').setAttribute('aria-expanded', String($('app-menu').matches(':popover-open'))))
window.addEventListener('resize', closeMenus)
$('inline-note-keep').addEventListener('click', closeInlineNote)
$('inline-note-form').addEventListener('submit', event => {
  event.preventDefault()
  const id = inlineNote?.id
  if (!id) return
  const note = $<HTMLTextAreaElement>('inline-note-text').value
  act(async () => {
    try {
      applyState(await api.editFinding(id, note))
      if (inlineNote?.id === id) closeInlineNote()
      status('Note saved.')
    } catch (error) {
      if (inlineNote?.id === id) $('inline-note-error').textContent = error instanceof Error ? error.message : 'Could not save the note.'
      throw error
    }
  })
})
$('inline-note').addEventListener('keydown', event => {
  if (event.isComposing) return
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeInlineNote() }
  else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    $<HTMLFormElement>('inline-note-form').requestSubmit()
  }
})
document.addEventListener('keydown', event => {
  // Main intercepts native shortcuts (including guest focus) and prevents their
  // keydown. This handles shell-only dispatch without handling that event twice.
  if (!state || event.defaultPrevented || event.repeat || event.isComposing) return
  if (event.key === 'Escape' && state.chrome.zen && !document.querySelector('dialog[open], .popup-menu:popover-open')) {
    event.preventDefault()
    if (inlineNote) closeInlineNote()
    else if (zenFindingsOpen) showZenFindings(false)
    else toggleChrome('zen')
    return
  }
  if (!state.chrome.keyboardShortcuts || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return
  const key = chromeShortcuts[event.key.toLowerCase()]
  if (!key) return
  event.preventDefault()
  toggleChrome(key)
})
$('pane-form').addEventListener('submit', event => {
  event.preventDefault()
  const id = editingPane || crypto.randomUUID()
  const wasEditing = editingPane !== null
  const label = $<HTMLInputElement>('pane-label').value.trim()
  const url = $<HTMLInputElement>('pane-url').value
  const context = $<HTMLTextAreaElement>('pane-context').value
  const colour = $<HTMLSelectElement>('pane-colour').value as RoleColour
  act(async () => {
    const startUrl = pageUrl(url)
    const previous = state.panes.find(item => item.id === id)
    if (wasEditing && !previous) throw new Error('This pane has been removed.')
    const pane: Pane = { id, session: id, hidden: false, width: 'fill', ...previous, label, startUrl, context, colour }
    applyState(await api.savePanes(previous ? state.panes.map(item => item.id === id ? pane : item) : [...state.panes, pane], state.revision))
    $<HTMLDialogElement>('pane-dialog').close()
    if (previous && previous.startUrl !== startUrl) await views.get(id)!.webview.loadURL(startUrl)
    status('Pane saved. Links opened from this pane share its session; independently added panes stay isolated.')
  })
})
$('note-form').addEventListener('submit', event => {
  event.preventDefault()
  const id = editingFinding!
  const note = $<HTMLTextAreaElement>('note-text').value
  act(async () => {
    applyState(await api.editFinding(id, note))
    $<HTMLDialogElement>('note-dialog').close()
    status('Note saved.')
  })
})
function openGeneralNote(): void {
  const pane = $<HTMLSelectElement>('general-pane')
  pane.replaceChildren(new Option('No pane', ''))
  for (const item of state.panes) pane.add(new Option(item.label, item.id))
  $<HTMLTextAreaElement>('general-text').value = ''
  $<HTMLDialogElement>('general-dialog').showModal()
  $<HTMLTextAreaElement>('general-text').focus()
}
$('general-note').addEventListener('click', openGeneralNote)
$('general-note-collapsed').addEventListener('click', openGeneralNote)
$('general-form').addEventListener('submit', event => {
  event.preventDefault()
  const note = $<HTMLTextAreaElement>('general-text').value
  const paneId = $<HTMLSelectElement>('general-pane').value || undefined
  act(async () => {
    applyState(await api.addGeneralNote(note, paneId))
    $<HTMLDialogElement>('general-dialog').close()
    status('General note saved.')
  })
})
$('sensitive').addEventListener('click', () => {
  closeMenus()
  $<HTMLTextAreaElement>('sensitive-paths').value = state.sensitivePaths.join('\n')
  $<HTMLDialogElement>('sensitive-dialog').showModal()
})
$('sensitive-form').addEventListener('submit', event => {
  event.preventDefault()
  const paths = $<HTMLTextAreaElement>('sensitive-paths').value.split('\n')
  act(async () => {
    applyState(await api.saveSensitivePaths(paths))
    $<HTMLDialogElement>('sensitive-dialog').close()
    status('Sensitive paths saved for future captures.')
  })
})
for (const id of ['filter-pane', 'filter-archive', 'filter-status', 'filter-kind', 'filter-search']) {
  $(id).addEventListener(id === 'filter-search' ? 'input' : 'change', renderQueue)
}
$('select-shown').addEventListener('click', () => { for (const finding of shownFindings()) selected.add(finding.id); renderQueue() })
$('clear-selection').addEventListener('click', () => { selected.clear(); renderQueue() })
$('archive-selection').addEventListener('click', () => archive([...selected]))
$('archive-all-sent').addEventListener('click', () => archive())
$('export').addEventListener('click', () => send('export'))
$('copy-agent').addEventListener('click', () => send('copy'))
$('copy-agent-collapsed').addEventListener('click', () => send('copy'))
$('zen-copy').addEventListener('click', () => send('copy'))
$('copy-path').addEventListener('click', () => act(async () => { await api.copyExportPath(); status('Export path copied.') }))
$('screenshot-full').addEventListener('error', () => status('Could not load the full-size screenshot.', true))
void run(async () => {
  const loaded = await api.load()
  guestPreload = loaded.guestPreload
  applyState(loaded.state)
  const unsubscribe = api.onEvent(event => {
    if (event.kind === 'state') applyState(event.state)
    else if (event.kind === 'notice') status(event.message, true)
    else toggleChrome(event.key)
  })
  window.addEventListener('beforeunload', unsubscribe, { once: true })
  status('Ready. Sign in directly inside each pane. No credentials are collected by the review shell.')
  document.body.setAttribute('aria-busy', 'false')
})
