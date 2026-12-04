import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, protocol, session, shell, webContents } from 'electron'
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { copyPane, findingsByIds, findingsToSend, initialState, isSensitive, minimalSelection, pageUrl, prepareExport, redactSensitiveFinding, renderMarkdown, screenshotName, sensitivePageUrl } from '../shared/logic'
import { chromeShortcuts, type AppState, type ElementFinding, type ExportPane, type Finding, type LinkAction, type ReviewEvent, type Selection } from '../shared/model'
import { batchIdsSchema, chromeSchema, panesSchema, parseTiling, pathsSchema, selectionSchema, stateSchema, workspaceSizeSchema } from '../shared/schema'
import { addTile, retainTiles } from '../shared/tiling'
import { guestWorkspaceKeys } from '../shared/workspace'
import { productName } from '../../package.json'
import windowIcon from '../../build/icons/256x256.png?asset'

app.setName(productName)
const customData = process.env.REVIEW_USER_DATA
if (customData) app.setPath('userData', resolve(customData))
protocol.registerSchemesAsPrivileged([{ scheme: 'review-capture', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
let window: BrowserWindow
let state: AppState
let store: string
let workspace = { x: 0, y: 0, width: 0, height: 0 }
let captureDir: string
let workspaceMode = false
let recordingChord = false
let forwardingChordTo: Electron.WebContents | undefined
const mac = process.platform === 'darwin'
const guestPreload = resolve(import.meta.dirname, '../preload/guest.cjs')
const guests = new Map<number, string>()
interface GuestAttachment {
  promise: Promise<string>
  resolve(paneId: string): void
  reject(error: Error): void
}
const attachments = new Map<number, GuestAttachment>()
let operations = Promise.resolve<unknown>(undefined)

function serial<T>(operation: () => Promise<T>): Promise<T> {
  const result = operations.then(operation)
  operations = result.catch(() => undefined)
  return result
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid text field.')
  return value
}
async function persist(nextState: AppState): Promise<AppState> {
  nextState = { ...nextState, revision: Math.max(nextState.revision, state?.revision ?? -1) + 1 }
  await writeFile(`${store}.tmp`, JSON.stringify(nextState, null, 2), { mode: 0o600 })
  await rename(`${store}.tmp`, store)
  state = nextState
  return state
}
function handle(channel: string, action: (...args: unknown[]) => Promise<unknown>): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
      throw new Error('This operation is only available to the review shell.')
    return serial(() => action(...args))
  })
}

function notify(event: ReviewEvent): void {
  if (window && !window.isDestroyed()) window.webContents.send('review:event', event)
}
function showFailure(error: unknown): void {
  notify({ kind: 'notice', message: error instanceof Error ? error.message : 'Operation failed.' })
}
function setWorkspaceMode(active: boolean, paneId?: string): void {
  workspaceMode = active && state.chrome.workspaceShortcuts
  notify({ kind: 'workspaceMode', active: workspaceMode, paneId })
}

function bindShortcuts(contents: Electron.WebContents, guest = false): void {
  const consumed = new Set<string>()
  contents.on('before-input-event', (event, input) => {
    if (forwardingChordTo === contents) return
    if (input.type === 'keyUp' || input.isAutoRepeat) {
      if (consumed.has(input.code)) event.preventDefault()
      if (input.type === 'keyUp') consumed.delete(input.code)
      return
    }
    if (input.type !== 'keyDown') return
    consumed.delete(input.code)
    if (!guest && recordingChord) return
    const prevent = (): void => { consumed.add(input.code); event.preventDefault() }
    const paneId = guest ? guests.get(contents.id) : undefined
    const key = input.key.toLowerCase()
    if (!input.isComposing) {
      const primary = mac ? input.meta && !input.control : input.control && !input.meta
      const binding = state.chrome.workspaceChord
      const chord = !input.alt && primary && input.shift === binding.startsWith('Shift+') && key === binding.at(-1)!.toLowerCase()
      const f6 = key === 'f6' && !input.alt && !input.meta && !input.control && !input.shift
      if (state.chrome.workspaceShortcuts && (chord || f6)) {
        if (chord && workspaceMode) {
          setWorkspaceMode(false, paneId)
          if (guest) return
          const targetId = [...guests].find(([, id]) => id === state.tiling.current)?.[0]
          const target = targetId === undefined ? undefined : webContents.fromId(targetId)
          if (target) {
            const modifiers: Electron.KeyboardInputEvent['modifiers'] = [mac ? 'meta' : 'control']
            if (input.shift) modifiers.push('shift')
            forwardingChordTo = target
            try {
              target.focus()
              target.sendInputEvent({ type: 'keyDown', keyCode: binding.at(-1)!, modifiers })
              target.sendInputEvent({ type: 'keyUp', keyCode: binding.at(-1)!, modifiers })
            } finally { forwardingChordTo = undefined }
          }
        } else if (!workspaceMode) setWorkspaceMode(true, paneId)
        prevent()
        return
      }
      const chrome = state.chrome.keyboardShortcuts && input.shift && (input.control || input.meta) && !input.alt && chromeShortcuts[key]
      if (chrome) { prevent(); notify({ kind: 'toggleChrome', key: chrome }); return }
    }
    if (!guest || !workspaceMode) return
    prevent()
    if (!input.isComposing && !input.alt && !input.meta && !input.control && guestWorkspaceKeys.has(input.key))
      notify({ kind: 'workspaceKey', key: input.key })
  })
  if (guest) contents.on('before-mouse-event', (_, input) => {
    if (input.type !== 'mouseDown') return
    const paneId = guests.get(contents.id)
    if (workspaceMode || (paneId && paneId !== state.tiling.current)) setWorkspaceMode(false, paneId)
  })
}

async function openLink(rawPaneId: unknown, rawUrl: unknown, rawAction: unknown): Promise<AppState> {
  const source = state.panes.find(pane => pane.id === rawPaneId)
  if (!source) throw new Error('Source pane is no longer available.')
  const url = pageUrl(text(rawUrl, 8192))
  const action = text(rawAction, 20)
  if (action !== 'pane' && action !== 'here' && action !== 'external') throw new Error('Invalid link action.')
  if (action === 'external') {
    await shell.openExternal(url)
    return state
  }
  if (action === 'here') {
    const id = [...guests].find(([, paneId]) => paneId === source.id)?.[0]
    const guest = id === undefined ? undefined : webContents.fromId(id)
    if (!guest) throw new Error('Source page is no longer available.')
    await guest.loadURL(url)
    return state
  }
  if (state.panes.length >= 16) throw new Error('The 16-pane limit is reached. Remove a pane before opening another.')
  const pane = copyPane(source, state.panes, randomUUID(), url)
  const index = state.panes.indexOf(source)
  const panes = [...state.panes.slice(0, index + 1), pane, ...state.panes.slice(index + 1)]
  const tiling = addTile(state.tiling, workspace, pane.id, source.id)
  const next = await persist({ ...state, panes, tiling })
  notify({ kind: 'state', state: next })
  return next
}

function openGuestLink(guest: Electron.WebContents, url: string, action: LinkAction): void {
  const attachment = attachments.get(guest.id)
  if (!attachment) return
  void attachment.promise.then(paneId => serial(() => openLink(paneId, url, action))).catch(showFailure)
}

async function geometryMatches(guest: Electron.WebContents, selection: Selection): Promise<boolean> {
  return await guest.executeJavaScript(`(() => {
    const element = document.querySelector(${JSON.stringify(selection.selector)})
    if (!element) return false
    const rect = element.getBoundingClientRect()
    const expected = ${JSON.stringify(selection.bbox)}
    return innerWidth === ${selection.viewport.width} && innerHeight === ${selection.viewport.height} &&
      ['x', 'y', 'width', 'height'].every(key => rect[key] === expected[key])
  })()`) === true
}

async function capture(rawPaneId: unknown, rawGuestId: unknown, raw: unknown): Promise<AppState> {
  const pane = state.panes.find(item => item.id === rawPaneId)
  const guest = typeof rawGuestId === 'number' ? webContents.fromId(rawGuestId) : undefined
  if (!pane || !guest || guests.get(guest.id) !== pane.id) throw new Error('Pane is no longer available.')
  const currentUrl = guest.getURL()
  const sensitive = isSensitive(currentUrl, state.sensitivePaths)
  const parsedSelection = selectionSchema.parse(raw)
  const selection = sensitive ? minimalSelection(parsedSelection) : parsedSelection
  if (selection.url !== (sensitive ? sensitivePageUrl(currentUrl) : currentUrl))
    throw new Error('Page changed; pick the element again.')
  const id = randomUUID()
  let screenshot = 'skipped: sensitive path'
  if (!sensitive) {
    if (!await geometryMatches(guest, selection)) throw new Error('Page layout changed; pick the element again.')
    const image = await guest.capturePage()
    if (guest.isDestroyed() || guest.getURL() !== currentUrl || isSensitive(guest.getURL(), state.sensitivePaths))
      throw new Error('Page changed during capture; pick the element again.')
    if (!await geometryMatches(guest, selection)) throw new Error('Page layout changed during capture; pick the element again.')
    screenshot = `${id}.png`
    await writeFile(join(captureDir, screenshot), image.toPNG(), { mode: 0o600 })
  }
  const finding: ElementFinding = {
    ...selection, kind: 'element', timestamp: new Date().toISOString(), id, paneId: pane.id,
    role: pane.label, note: '', screenshot, paneSnapshot: { id: pane.id, label: pane.label, context: pane.context }
  }
  try {
    return await persist({ ...state, findings: [...state.findings, finding] })
  } catch (error) {
    if (!sensitive) await unlink(join(captureDir, screenshot))
    throw error
  }
}
function selectedFindings(rawIds: unknown): Finding[] {
  const ids = batchIdsSchema.parse(rawIds)
  if (!ids?.length) throw new Error('Select at least one finding.')
  return findingsByIds(state.findings, ids)
}
async function setArchived(selected: Finding[], archived: boolean): Promise<AppState> {
  const ids = new Set(selected.filter(finding => archived ? !finding.archivedAt : !!finding.archivedAt).map(finding => finding.id))
  if (!ids.size) return state
  const timestamp = archived ? new Date().toISOString() : undefined
  return persist({
    ...state,
    findings: state.findings.map(finding => {
      if (!ids.has(finding.id)) return finding
      if (timestamp) return { ...finding, archivedAt: timestamp }
      const { archivedAt: _archivedAt, ...restored } = finding
      return restored
    })
  })
}
async function deleteArchived(rawIds: unknown): Promise<AppState> {
  const selected = selectedFindings(rawIds)
  if (selected.some(finding => !finding.archivedAt)) throw new Error('Only archived findings can be permanently deleted.')
  const ids = new Set(selected.map(finding => finding.id))
  await persist({ ...state, findings: state.findings.filter(finding => !ids.has(finding.id)) })
  for (const finding of selected) {
    if (finding.kind !== 'element' || finding.screenshot.startsWith('skipped:')) continue
    try { await unlink(join(captureDir, finding.screenshot)) } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue
      throw new Error(`Finding deleted, but capture PNG cleanup failed: ${error instanceof Error ? error.message : 'Unknown file error'}`, { cause: error })
    }
  }
  return state
}
async function exportBatch(rawIds: unknown, copyForAgent = false): Promise<AppState> {
  const selected = findingsToSend(state.findings, batchIdsSchema.parse(rawIds))
  if (!selected.length) throw new Error('There are no unsent active findings.')
  const selectedIds = new Set(selected.map(finding => finding.id))
  const exportedAt = new Date().toISOString()
  const folder = join(app.getPath('userData'), 'exports', exportedAt.replace(/[:.]/g, '-'))
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const findings: Finding[] = []
  for (const [index, finding] of selected.entries()) {
    if (finding.kind === 'general') {
      findings.push({ ...finding, exportedAt })
      continue
    }
    let screenshot = finding.screenshot
    if (!screenshot.startsWith('skipped:')) {
      screenshot = screenshotName(finding, index)
      await copyFile(join(captureDir, finding.screenshot), join(folder, screenshot))
    }
    findings.push(redactSensitiveFinding({ ...finding, screenshot, exportedAt }))
  }
  const prepared = prepareExport(findings, state.panes)
  const json = JSON.stringify({ schemaVersion: 2, exportedAt, ...prepared }, null, 2)
  await writeFile(join(folder, 'findings.json'), json, { mode: 0o600 })
  const source = JSON.parse(json) as { findings: Finding[]; panes: ExportPane[]; exportedAt: string }
  await writeFile(join(folder, 'findings.md'), renderMarkdown(source.findings, source.exportedAt, undefined, source.panes), { mode: 0o600 })
  if (copyForAgent) clipboard.writeText(renderMarkdown(source.findings, source.exportedAt, folder, source.panes))
  return persist({
    ...state,
    findings: state.findings.map(finding => selectedIds.has(finding.id) ? { ...finding, exportedAt } : finding),
    lastExport: folder
  })
}

async function createWindow(): Promise<void> {
  workspaceMode = recordingChord = false
  window = new BrowserWindow({
    width: 1540, height: 1000, minWidth: 900, minHeight: 620, title: productName,
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    ...(process.platform === 'linux' || (process.platform === 'win32' && !app.isPackaged) ? { icon: windowIcon } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true
    }
  })
  if (process.platform === 'darwin') window.setWindowButtonVisibility(!state.chrome.zen)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  bindShortcuts(window.webContents)
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', (event, preferences, params) => {
    const pane = state.panes.find(item => `persist:${item.session}` === params.partition)
    try { pageUrl(params.src) } catch { event.preventDefault(); return }
    if (!pane) { event.preventDefault(); return }
    preferences.preload = guestPreload
    preferences.nodeIntegration = false
    preferences.contextIsolation = true
    preferences.sandbox = true
    preferences.webSecurity = true
    preferences.webviewTag = false
  })
  window.webContents.on('did-attach-webview', (_, guest) => {
    if (!state.panes.some(pane => guest.session === session.fromPartition(`persist:${pane.session}`))) { guest.close(); return }
    const attachment = Promise.withResolvers<string>()
    attachments.set(guest.id, attachment)
    void attachment.promise.catch(() => undefined)
    guest.once('destroyed', () => {
      guests.delete(guest.id)
      attachments.delete(guest.id)
      attachment.reject(new Error('Source pane was closed.'))
    })
    bindShortcuts(guest, true)
    guest.setWindowOpenHandler(({ url }) => { openGuestLink(guest, url, 'pane'); return { action: 'deny' } })
    guest.on('context-menu', (_, params) => {
      if (!params.linkURL) return
      try { pageUrl(params.linkURL) } catch { return }
      Menu.buildFromTemplate([
        { label: 'Open in new pane', click: () => openGuestLink(guest, params.linkURL, 'pane') },
        { label: 'Open here', click: () => openGuestLink(guest, params.linkURL, 'here') },
        { label: 'Open in system browser', click: () => openGuestLink(guest, params.linkURL, 'external') }
      ]).popup({ window })
    })
    guest.session.setPermissionRequestHandler((_, __, callback) => callback(false))
    guest.session.setPermissionCheckHandler(() => false)
    guest.on('will-navigate', (event, url) => {
      try { pageUrl(url) } catch { event.preventDefault() }
    })
    guest.on('will-redirect', (event, url) => {
      try { pageUrl(url) } catch { event.preventDefault() }
    })
  })
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

async function start(): Promise<void> {
  await app.whenReady()
  const root = app.getPath('userData')
  await mkdir(root, { recursive: true, mode: 0o700 })
  store = join(root, 'state.json')
  captureDir = join(root, 'captures')
  await mkdir(captureDir, { recursive: true, mode: 0o700 })
  try {
    const stored: unknown = JSON.parse(await readFile(store, 'utf8'))
    const loaded = stateSchema.parse(stored)
    if (JSON.stringify(loaded) !== JSON.stringify(stored)) await persist(loaded)
    else state = loaded
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Could not read app state; the original file has been kept.')
    state = initialState()
  }
  protocol.handle('review-capture', request => {
    const url = new URL(request.url)
    const filename = /^\/([a-f0-9-]{36}\.png)$/.exec(url.pathname)?.[1]
    if (!['GET', 'HEAD'].includes(request.method) || url.host !== 'capture' || url.search || !filename ||
      !state.findings.some(finding => finding.kind === 'element' && finding.screenshot === filename))
      return new Response('Not found', { status: 404 })
    return net.fetch(pathToFileURL(join(captureDir, filename)).href)
  })
  handle('review:load', async () => ({ state, guestPreload: pathToFileURL(guestPreload).href, userData: root }))
  const requireRevision = (revision: unknown): void => {
    if (revision === state.revision) return
    notify({ kind: 'state', state })
    throw new Error('Panes changed in another action. Try again.')
  }
  handle('review:panes', async (value, revision, rawTiling) => {
    requireRevision(revision)
    const panes = panesSchema.parse(value)
    const tiling = rawTiling === undefined ? retainTiles(state.tiling, panes.map(pane => pane.id)) : parseTiling(rawTiling, panes)
    return persist({ ...state, panes, tiling })
  })
  handle('review:chrome', async value => {
    const next = await persist({ ...state, chrome: chromeSchema.parse(value) })
    if (workspaceMode && !next.chrome.workspaceShortcuts) setWorkspaceMode(false)
    if (process.platform === 'darwin') window.setWindowButtonVisibility(!next.chrome.zen)
    return next
  })
  handle('review:tiling', async (value, revision) => {
    requireRevision(revision)
    return persist({ ...state, tiling: parseTiling(value, state.panes) })
  })
  handle('review:workspace-size', async (width, height) => {
    workspace = { ...workspace, width: workspaceSizeSchema.parse(width), height: workspaceSizeSchema.parse(height) }
  })
  handle('review:workspace-mode', async active => {
    if (typeof active !== 'boolean') throw new Error('Invalid workspace mode.')
    setWorkspaceMode(active)
  })
  handle('review:record-workspace-chord', async active => {
    if (typeof active !== 'boolean') throw new Error('Invalid chord recording state.')
    recordingChord = active
  })
  handle('review:associate', async (paneId, guestId) => {
    const pane = state.panes.find(pane => pane.id === paneId)
    const guest = typeof guestId === 'number' ? webContents.fromId(guestId) : undefined
    const attachment = guest ? attachments.get(guest.id) : undefined
    if (!pane || !guest || !attachment || guest.session !== session.fromPartition(`persist:${pane.session}`) ||
      (guests.has(guest.id) && guests.get(guest.id) !== pane.id))
      throw new Error('Guest does not belong to this pane.')
    guests.set(guest.id, pane.id)
    attachment.resolve(pane.id)
  })
  handle('review:open-link', openLink)
  handle('review:sensitive', async value => persist({ ...state, sensitivePaths: pathsSchema.parse(value) }))
  handle('review:capture', capture)
  handle('review:edit', async (id, note) => {
    const finding = state.findings.find(item => item.id === id && !item.exportedAt && !item.archivedAt)
    if (!finding) throw new Error('Active unsent finding not found.')
    const noteText = text(note, 20000)
    return persist({ ...state, findings: state.findings.map(item => item === finding ? { ...item, note: noteText } : item) })
  })
  handle('review:general', async (note, paneId) => {
    const noteText = text(note, 20000)
    if (!noteText.trim()) throw new Error('Write a note before saving.')
    const pane = paneId === undefined ? undefined : state.panes.find(pane => pane.id === paneId)
    if (paneId !== undefined && !pane) throw new Error('Selected pane no longer exists.')
    const finding: Finding = {
      kind: 'general', id: randomUUID(), timestamp: new Date().toISOString(), note: noteText,
      ...(pane ? { paneId: pane.id, role: pane.label, paneSnapshot: { id: pane.id, label: pane.label, context: pane.context } } : {})
    }
    return persist({ ...state, findings: [...state.findings, finding] })
  })
  handle('review:delete', async id => {
    const finding = state.findings.find(item => item.id === id && !item.exportedAt && !item.archivedAt)
    if (!finding) throw new Error('Active unsent finding not found.')
    await persist({ ...state, findings: state.findings.filter(item => item !== finding) })
    if (finding.kind === 'element' && !finding.screenshot.startsWith('skipped:')) await unlink(join(captureDir, finding.screenshot))
    return state
  })
  handle('review:archive', async ids => setArchived(selectedFindings(ids), true))
  handle('review:archive-all-sent', async () => setArchived(state.findings.filter(finding => finding.exportedAt && !finding.archivedAt), true))
  handle('review:restore', async ids => setArchived(selectedFindings(ids), false))
  handle('review:delete-archived', deleteArchived)
  handle('review:export', async ids => exportBatch(ids))
  handle('review:copy-agent', async ids => exportBatch(ids, true))
  handle('review:copy-finding', async id => {
    const finding = state.findings.find(finding => finding.id === id)
    if (!finding) throw new Error('Finding not found.')
    const prepared = prepareExport([finding], state.panes)
    clipboard.writeText(renderMarkdown(prepared.findings, new Date().toISOString(), captureDir, prepared.panes))
  })
  handle('review:copy', async () => { if (state.lastExport) clipboard.writeText(state.lastExport) })
  await createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow() })
  app.on('window-all-closed', () => app.quit())
}
void start().catch(error => {
  dialog.showErrorBox(`${productName} could not start`, error instanceof Error ? error.message : 'Startup failed.')
  app.quit()
})
