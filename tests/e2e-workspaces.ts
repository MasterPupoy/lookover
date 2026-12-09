import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { ElectronApplication, Page } from 'playwright'
import type { Finding, WorkspaceInfo } from '../src/shared/model'

interface Fixture {
  page(): Page
  app(): ElectronApplication
  data: string
  base: string
  addPaneAt(label: string, url: string): Promise<void>
  guestIds(): Promise<number[]>
  guestValue(id: number, expression: string): Promise<unknown>
  waitRole(id: number, role: string): Promise<void>
  annotate(index: number, selector: string, note: string): Promise<void>
  nativeKey(key: string, modifiers?: Electron.KeyboardInputEvent['modifiers'], id?: number): Promise<void>
  relaunch(): Promise<void>
}

export async function proveWorkspaces(fixture: Fixture): Promise<void> {
  const { page, base, guestValue, waitRole, nativeKey } = fixture
  const state = () => page().evaluate(() => window.review.load().then(result => result.state))
  const button = (name: string | RegExp) => page().getByRole('button', { name, exact: typeof name === 'string' })
  const workspace = (name: string) => page().locator('#workspace-name').filter({ hasText: name }).waitFor()
  const switcher = () => page().locator('#workspace-switcher')
  const library = () => page().locator('#workspace-library')
  const search = () => page().locator('#workspace-search')
  const manageMenu = () => page().locator('#workspace-manage')
  const overview = () => page().locator('#workspace-overview')
  const scope = () => page().locator('#filter-scope')
  const folderRow = (name: string) => library().locator('.lo-ws-folder .lo-ws-tree-open').filter({ hasText: name })
  const shownNotes = () => page().locator('#queue .finding > p:first-of-type').allTextContents()
  const screenshot = (name: string) => page().screenshot({ path: join('/tmp/lookover-workspaces', `${name}.png`), mask: [page().locator('#export-path')], maskColor: '#141d29' })
  const infoShot = (name: string) => page().screenshot({ path: join('/tmp/lookover-workspace-info', `${name}.png`), mask: [page().locator('#export-path')], maskColor: '#141d29' })
  const infoView = () => page().locator('#workspace-info')
  const infoEditor = () => page().locator('#workspace-info-editor')
  const infoUrl = `${base}/workspace-info-preview`
  const projectInfo = `Local directory: ~/code/example-shop\nRepo: https://app.example.test/example-shop\nReview: ${infoUrl}\n\nfile:///example/shop/checklist.txt\n/example/shop\n<b id="example-markup">literal text</b>`
  const independentInfo = 'Independent workspace: ~/code/example-catalog'
  const scratchInfo = 'Outside workspace: ~/code/example-scratch'
  const waitNotes = async (count: number) => {
    await page().waitForFunction(count => document.querySelectorAll('#queue .finding').length === count, count)
  }
  const waitGuest = async (paneId: string) => {
    const view = page().locator(`.pane[data-pane-id="${paneId}"] webview`)
    await view.waitFor({ state: 'attached' })
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      const id = await view.evaluate(element => (element as Electron.WebviewTag).getWebContentsId()).catch(() => 0)
      if (id > 0) return id
      await delay(30)
    }
    throw new Error(`Guest not attached: ${paneId}`)
  }
  const navigate = async (paneId: string, path: string) => {
    const field = page().locator(`.pane[data-pane-id="${paneId}"] .page-url`)
    await field.fill(`${base}${path}`)
    await field.press('Enter')
  }
  const note = async (text: string) => {
    await page().locator('#general-note').click()
    await page().locator('#general-text').fill(text)
    await page().locator('#general-form button[type="submit"]').click()
    await page().locator('#general-dialog').waitFor({ state: 'hidden' })
  }
  const openSwitcher = async () => {
    await page().locator('#workspace-switcher-button').click()
    await switcher().waitFor()
  }
  const editInfo = async (text: string, entry = switcher()) => {
    await entry.getByRole('button', { name: 'Info…', exact: true }).click()
    await infoView().getByRole('button', { name: 'Edit info', exact: true }).click()
    await infoEditor().getByRole('textbox', { name: 'Workspace info', exact: true }).fill(text)
  }
  const saveInfo = async () => {
    await infoEditor().getByRole('button', { name: 'Save', exact: true }).click()
    await infoEditor().waitFor({ state: 'hidden' })
  }
  const dismissInfo = () => infoView().getByRole('button', { name: 'Done', exact: true }).click()
  const closeSwitcher = () => switcher().getByRole('button', { name: 'Close Workspaces', exact: true }).click()
  const open = async (name: string, type = false, path?: string) => {
    await openSwitcher()
    if (type) {
      await search().fill(name)
      await search().press('Enter')
    } else {
      const option = switcher().getByRole('option', { name: new RegExp(`^${name}`) })
      await (path ? option.filter({ hasText: path }) : option).click()
    }
    await workspace(name)
    await switcher().waitFor({ state: 'hidden' })
  }
  const openLibrary = async () => {
    if (await library().isVisible()) return
    await openSwitcher()
    await button('Open Library').click()
    await library().waitFor()
  }
  const closeLibrary = async () => {
    if (await library().isVisible()) await library().getByRole('button', { name: 'Close Library', exact: true }).click()
  }
  const manage = async (name: string, id?: string) => {
    await openLibrary()
    const action = library().getByRole('button', { name: `Manage ${name}`, exact: true })
    await (id ? action.and(library().locator(`[data-ws-focus="manage:${id}"]`)) : action).click()
    await manageMenu().waitFor()
  }
  const submitName = async (name: string, action: RegExp) => {
    const input = page().getByRole('textbox', { name: /^(Workspace name|Folder name|Name)$/ })
    await input.fill(name)
    await button(action).click()
  }
  const createWorkspace = async (name: string) => {
    await openLibrary()
    await library().getByRole('button', { name: 'New workspace', exact: true }).click()
    await submitName(name, /^Create workspace$/)
    await workspace(name)
    await closeLibrary()
  }
  const waitFolders = async (name: string) => {
    await page().waitForFunction(name => window.review.load().then(({ state }) => state.folders.some(folder => folder.name === name)), name)
  }

  await fixture.addPaneAt('Reviewer', base)
  const migrated = await state()
  const sourceId = migrated.activeWorkspaceId
  const sourcePane = migrated.panes[0]
  const originalGuest = await waitGuest(sourcePane.id)
  await waitRole(originalGuest, 'anonymous')
  await navigate(sourcePane.id, '/login?as=admin')
  await waitRole(originalGuest, 'admin')
  await navigate(sourcePane.id, '/workspace-review?example=1#review')
  await page().waitForFunction(expected => (document.querySelector('.pane.current webview') as Electron.WebviewTag)?.getURL() === expected, `${base}/workspace-review?example=1#review`)
  await waitRole(originalGuest, 'admin')
  await guestValue(originalGuest, 'window.workspaceMarker = "same page"; window.workspaceKeys = []; document.addEventListener("keydown", e => window.workspaceKeys.push(e.key))')
  await nativeKey('Space', [], originalGuest)
  await guestValue(originalGuest, '(() => { const { promise, resolve } = Promise.withResolvers(); setTimeout(resolve, 0); return promise })()')
  assert.deepEqual(await guestValue(originalGuest, 'window.workspaceKeys'), [' '])
  assert.equal(await switcher().isVisible(), false)
  await fixture.annotate(0, '#action', 'Review button needs clearer copy')
  assert.equal(await page().locator('#workspace-info-indicator').isVisible(), false)
  await openSwitcher()
  await editInfo(projectInfo)
  await infoEditor().getByText("Don't put passwords here. Info is included when you copy or export findings and is visible to approved agents for this workspace.").waitFor()
  await infoShot('01-editor')
  await saveInfo()
  assert.equal(await infoView().locator('.lo-ws-info-text').textContent(), projectInfo)
  assert.equal(await infoView().locator('#example-markup').count(), 0)
  assert.deepEqual(await infoView().getByRole('link').allTextContents(), ['https://app.example.test/example-shop', infoUrl])
  await infoShot('02-view-with-links')
  await dismissInfo()
  await switcher().getByRole('option', { name: /^My workspace/ }).click({ button: 'right' })
  await editInfo('Unsaved example draft', manageMenu())
  await infoEditor().getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await infoView().locator('.lo-ws-info-text').textContent(), projectInfo)
  await dismissInfo()
  await closeSwitcher()
  await page().locator('#workspace-info-indicator').waitFor()
  await openLibrary()
  await button('+ Save current page as a link').click()
  await page().getByRole('textbox', { name: 'Link label', exact: true }).fill('Review page')
  await button('Save link').click()
  await library().getByRole('button', { name: 'Review page', exact: true }).waitFor()
  assert.equal((await state()).workspaces.find(item => item.id === sourceId)!.links[0].url, `${base}/workspace-review`)
  await closeLibrary()
  await openLibrary()
  await library().getByRole('button', { name: 'New folder', exact: true }).click()
  await library().getByRole('textbox', { name: /folder name/i }).fill('Quality checks')
  await library().getByRole('textbox', { name: /folder name/i }).press('Enter')
  await waitFolders('Quality checks')
  const parentId = (await state()).folders.find(folder => folder.name === 'Quality checks')!.id
  await folderRow('Quality checks').click()
  await overview().getByRole('button', { name: 'New subfolder', exact: true }).click()
  await library().getByRole('textbox', { name: /folder name/i }).fill('Release checks')
  await library().getByRole('textbox', { name: /folder name/i }).press('Enter')
  await waitFolders('Release checks')
  const folder = (await state()).folders.find(item => item.name === 'Release checks')!
  assert.equal(folder.parentId, parentId)
  await manage('My workspace')
  await screenshot('03-manage-menu')
  await manageMenu().getByRole('button', { name: /move to folder/i }).click()
  await page().getByRole('combobox', { name: 'Destination', exact: true }).selectOption(folder.id)
  await button('Move').click()
  await page().waitForFunction(({ id, target }) => window.review.load().then(({ state }) => state.workspaces.some(item => item.id === id && item.folderId === target)), { id: sourceId, target: folder.id })
  await closeLibrary()

  await createWorkspace('Second review')
  await manage('Second review')
  await manageMenu().getByRole('button', { name: 'Rename', exact: true }).click()
  await submitName('Independent review', /^Rename$/)
  await workspace('Independent review')
  await closeLibrary()
  await manage('Independent review')
  await editInfo(independentInfo, manageMenu())
  await saveInfo()
  await dismissInfo()
  await closeLibrary()
  const independentId = (await state()).activeWorkspaceId
  const parked = page().locator(`.pane[data-pane-id="${sourcePane.id}"]`)
  assert(await parked.evaluate(element => element.classList.contains('minimized') && element.querySelector('webview')!.isConnected && getComputedStyle(element).display !== 'none'))
  await waitNotes(0)
  await fixture.addPaneAt('Independent', base)
  const independentPane = (await state()).panes[0]
  await waitRole(await waitGuest(independentPane.id), 'anonymous')
  const independentIndex = (await fixture.guestIds()).indexOf(await waitGuest(independentPane.id))
  await fixture.annotate(independentIndex, '#action', 'Independent button label')
  await openLibrary()
  await library().locator('.lo-ws-tree-open[draggable=true]').filter({ hasText: 'Independent review' }).dragTo(folderRow('Release checks'))
  await page().waitForFunction(({ id, target }) => window.review.load().then(({ state }) => state.workspaces.some(item => item.id === id && item.folderId === target)), { id: independentId, target: folder.id })
  await screenshot('02-library-with-folders')
  await closeLibrary()
  await openSwitcher()
  await screenshot('01-switcher')
  assert.equal(await switcher().getByRole('option', { name: /^My workspace/ }).locator('.lo-ws-info-hint').textContent(), 'ⓘ')
  await infoShot('03-switcher-hint')
  await switcher().getByRole('option', { name: /^My workspace/ }).click()
  await workspace('My workspace')
  assert.equal(await waitGuest(sourcePane.id), originalGuest)
  assert.equal(await guestValue(originalGuest, 'window.workspaceMarker'), 'same page')
  assert.deepEqual(await shownNotes(), ['Review button needs clearer copy'])
  await page().locator('#app-more').click()
  await page().locator('#toggle-workspace-shortcuts').click()
  await page().waitForFunction(() => document.getElementById('toggle-workspace-shortcuts')?.getAttribute('aria-pressed') === 'true')
  await nativeKey('F6', [], originalGuest)
  await page().locator('#workspace-hints').waitFor()
  await page().keyboard.press('Space')
  await switcher().waitFor()
  await search().fill('independent')
  await search().press('Enter')
  await workspace('Independent review')
  await switcher().waitFor({ state: 'hidden' })
  await page().keyboard.press('Escape')
  await page().locator('#workspace-hints').waitFor({ state: 'hidden' })
  await open('My workspace', true)
  assert.equal(await waitGuest(sourcePane.id), originalGuest)
  assert.deepEqual(await guestValue(originalGuest, 'window.workspaceKeys'), [' '])
  console.log('PASS mouse and Workspace mode Space switchers keep parked guest documents alive; page mode receives Space')

  await manage('My workspace')
  await manageMenu().getByRole('button', { name: /^Duplicate/ }).click()
  await submitName('Review copy', /^Duplicate workspace$|^Duplicate$/)
  await page().waitForFunction(() => window.review.load().then(({ state }) => state.workspaces.some(item => item.name === 'Review copy')))
  const copied = (await state()).workspaces.find(item => item.name === 'Review copy')!
  assert.notEqual(copied.panes[0].id, sourcePane.id)
  assert.equal(copied.panes[0].session, sourcePane.session)
  assert.equal(copied.tiling.current, copied.panes[0].id)
  assert.equal(copied.links[0]?.label, 'Review page')
  assert.equal(copied.info, projectInfo)
  assert(!(await state()).findings.some(item => item.workspaceId === copied.id))
  await closeLibrary()
  await open('Review copy')
  await waitRole(await waitGuest(copied.panes[0].id), 'admin')
  await manage('My workspace')
  await manageMenu().getByRole('button', { name: /put to sleep/i }).click()
  await button(/^Put to sleep$|^Sleep workspace$/).click()
  await page().locator(`.pane[data-pane-id="${sourcePane.id}"] webview`).waitFor({ state: 'detached' })
  await closeLibrary()
  await open('My workspace')
  const woken = await waitGuest(sourcePane.id)
  assert.notEqual(woken, originalGuest)
  await waitRole(woken, 'admin')
  assert.equal(await guestValue(woken, 'location.pathname'), '/workspace-review')
  assert.equal(await guestValue(woken, 'typeof window.workspaceMarker'), 'undefined')
  assert.equal((await state()).panes[0].startUrl, `${base}/`)
  console.log('PASS workspace duplicate shares Chromium partitions without findings; explicit sleep closes guests and wakes at the last safe page')

  await navigate(sourcePane.id, '/other-review-page')
  const waitPath = (id: number, path: string) => page().waitForFunction(({ id, path }) =>
    [...document.querySelectorAll('webview')].some(node => {
      const view = node as Electron.WebviewTag
      try { return view.getWebContentsId() === id && new URL(view.getURL()).pathname === path } catch { return false }
    }), { id, path })
  await waitPath(woken, '/other-review-page')
  await openLibrary()
  await library().getByRole('combobox', { name: 'Open Review page in a named pane' }).selectOption(sourcePane.id)
  await waitPath(woken, '/workspace-review')
  console.log('PASS saved workspace link opens in a chosen pane without replacing its guest')

  await createWorkspace('Scratch')
  await openSwitcher()
  await editInfo(scratchInfo)
  await saveInfo()
  await dismissInfo()
  await closeSwitcher()
  await note('Not in this folder')
  await open('My workspace')
  await openLibrary()
  await folderRow('Quality checks').click()
  await overview().waitFor()
  const overviewText = (await overview().textContent())!
  assert.match(overviewText, /Independent review.*1 pane · 1 active · 1 unsent/)
  assert.match(overviewText, /My workspace.*1 pane · 1 active · 1 unsent/)
  assert.doesNotMatch(overviewText, /Scratch/)
  await screenshot('05-folder-overview')
  await button('View folder findings').click()
  await scope().waitFor()
  assert.equal(await scope().inputValue(), `folder:${parentId}`)
  await waitNotes(2)
  assert.deepEqual(new Set(await shownNotes()), new Set(['Review button needs clearer copy', 'Independent button label']))
  await screenshot('06-scoped-findings')
  assert.match((await page().locator('#copy-agent').getAttribute('title'))!, /Includes workspace info for the findings sent/)
  await page().locator('#copy-agent').click()
  await page().waitForFunction(() => document.getElementById('status')?.textContent?.startsWith('Copied for agent · Folder:'))
  const copiedBatch = (await state()).lastExport!
  const clipboard = await fixture.app().evaluate(({ clipboard }) => clipboard.readText())
  for (const output of [clipboard, await readFile(join(copiedBatch, 'findings.md'), 'utf8')]) {
    assert.match(output, /Quality checks/)
    assert.match(output, /Review button needs clearer copy/)
    assert.match(output, /Independent button label/)
    assert.doesNotMatch(output, /Not in this folder/)
  }
  const copiedOutput: { workspaceInfo: WorkspaceInfo[] } = JSON.parse(await readFile(join(copiedBatch, 'findings.json'), 'utf8'))
  assert.deepEqual(copiedOutput.workspaceInfo, [
    { id: sourceId, name: 'My workspace', info: projectInfo },
    { id: independentId, name: 'Independent review', info: independentInfo }
  ])
  for (const output of [clipboard, await readFile(join(copiedBatch, 'findings.md'), 'utf8')]) {
    assert(output.indexOf('## Workspace info') > 0 && output.indexOf('## Workspace info') < output.indexOf('## Panes'))
    assert(output.includes(projectInfo) && output.includes(independentInfo))
    assert(!output.includes(scratchInfo) && !output.includes('Review copy'))
  }
  await page().locator('#select-shown').click()
  await page().locator('#export').click()
  await page().waitForFunction(() => document.getElementById('status')?.textContent?.startsWith('Batch exported · Folder:'))
  const batchPath = (await state()).lastExport!
  const batch: { findings: Finding[]; scope: string; workspaceInfo: WorkspaceInfo[] } = JSON.parse(await readFile(join(batchPath, 'findings.json'), 'utf8'))
  assert.equal(batch.scope, 'Folder: Quality checks')
  assert.deepEqual(new Set(batch.findings.map(item => item.workspaceId)), new Set([sourceId, independentId]))
  assert.deepEqual(batch.workspaceInfo, copiedOutput.workspaceInfo)
  assert(!(await state()).findings.find(item => item.note === 'Not in this folder')!.exportedAt)
  console.log('PASS folder findings include nested workspaces and scope Copy for agent and Export without sending outsiders')

  const independentCard = page().locator('#queue .finding').filter({ hasText: 'Independent button label' })
  await independentCard.getByRole('button', { name: 'Copy', exact: true }).click()
  await page().waitForFunction(() => document.getElementById('status')?.textContent?.includes('Finding copied'))
  assert(!(await fixture.app().evaluate(({ clipboard }) => clipboard.readText())).includes('## Workspace info'))
  await independentCard.getByRole('checkbox').check()
  await page().locator('#export').click()
  await page().waitForFunction(previous => window.review.load().then(({ state }) => state.lastExport !== previous), batchPath)
  const selectionPath = (await state()).lastExport!
  const selectedBatch: { workspaceInfo: WorkspaceInfo[] } = JSON.parse(await readFile(join(selectionPath, 'findings.json'), 'utf8'))
  assert.deepEqual(selectedBatch.workspaceInfo, [{ id: independentId, name: 'Independent review', info: independentInfo }])
  const selectedMarkdown = await readFile(join(selectionPath, 'findings.md'), 'utf8')
  assert(selectedMarkdown.includes(independentInfo) && !selectedMarkdown.includes(projectInfo) && !selectedMarkdown.includes(scratchInfo))
  console.log('PASS batch hand-off includes only workspace info for findings sent; card copy stays unchanged')

  await openLibrary()
  await folderRow('Quality checks').click()
  await overview().waitFor()
  await button('Duplicate folder').click()
  const duplicateFolder = page().locator('#workspace-duplicate-folder')
  await duplicateFolder.getByRole('textbox', { name: 'Folder name' }).fill('Quality checks copy')
  await duplicateFolder.getByRole('button', { name: 'Duplicate folder', exact: true }).click()
  await waitFolders('Quality checks copy')
  const duplicated = await state()
  const parentCopy = duplicated.folders.find(item => item.name === 'Quality checks copy')!
  const folderCopy = duplicated.folders.find(item => item.parentId === parentCopy.id)!
  const copiedWorkspaces = duplicated.workspaces.filter(item => item.folderId === folderCopy.id)
  assert.deepEqual(copiedWorkspaces.map(item => item.name).sort(), ['Independent review', 'My workspace', 'Review copy'])
  assert.equal(copiedWorkspaces.find(item => item.name === 'My workspace')!.panes[0].session, sourcePane.session)
  assert.equal(copiedWorkspaces.find(item => item.name === 'My workspace')!.info, projectInfo)
  assert.equal(copiedWorkspaces.find(item => item.name === 'Independent review')!.info, independentInfo)
  assert(!duplicated.findings.some(item => copiedWorkspaces.some(workspace => workspace.id === item.workspaceId)))
  const closeOverview = overview().getByRole('button', { name: /close/i })
  if (await overview().isVisible()) await closeOverview.click()
  console.log('PASS duplicate folder recursively copies workspace setups and shared partitions, never findings')

  const saved = (await state()).findings.find(item => item.workspaceId === sourceId)!
  assert(saved.kind === 'element')
  const dropped = (await state()).findings.find(item => item.workspaceId === independentId)!
  assert(dropped.kind === 'element')
  await manage('Independent review', independentId)
  await manageMenu().getByRole('button', { name: /^Delete/ }).click()
  await page().locator('#workspace-delete').getByRole('radio', { name: /delete them too/i }).check()
  await button('Delete workspace').click()
  await page().locator('#workspace-delete').waitFor({ state: 'hidden' })
  assert(!(await state()).findings.some(item => item.id === dropped.id))
  await assert.rejects(access(join(fixture.data, 'captures', dropped.screenshot)), { code: 'ENOENT' })
  await closeLibrary()
  await open('Review copy', false, 'Quality checks / Release checks')
  const copiedGuest = await waitGuest(copied.panes[0].id)
  await manage('My workspace', sourceId)
  await manageMenu().getByRole('button', { name: /^Delete/ }).click()
  await screenshot('04-delete-confirm')
  const keep = page().locator('#workspace-delete').getByRole('radio', { name: /keep them/i })
  assert(await keep.isChecked())
  await button('Delete workspace').click()
  await page().locator('#workspace-delete').waitFor({ state: 'hidden' })
  await closeLibrary()
  assert.equal((await state()).findings.find(item => item.id === saved.id)?.workspaceId, null)
  assert.equal((await state()).findings.find(item => item.id === saved.id)?.exportedAt, saved.exportedAt)
  await access(join(fixture.data, 'captures', saved.screenshot))
  await access(join(batchPath, 'findings.json'))
  await scope().selectOption('unfiled')
  await waitNotes(1)
  assert.deepEqual(await shownNotes(), ['Review button needs clearer copy'])
  assert.equal(await waitGuest(copied.panes[0].id), copiedGuest)
  await waitRole(copiedGuest, 'admin')
  console.log('PASS workspace deletion keeps or deletes notes as chosen and never clears browser site data or prior exports')

  const before = await state()
  await fixture.relaunch()
  const after = await state()
  assert.equal(after.activeWorkspaceId, copied.id)
  assert.deepEqual(after.folders, before.folders)
  assert.deepEqual(after.workspaces, before.workspaces)
  assert.deepEqual(after.findings, before.findings)
  assert.deepEqual(after.liveWorkspaceIds, [copied.id])
  assert.equal(await page().locator('webview').count(), 1)
  await waitRole(await waitGuest(copied.panes[0].id), 'admin')
  console.log('PASS workspace library, findings and shared partition survive relaunch; only the selected workspace starts live')
  await openSwitcher()
  await switcher().getByRole('button', { name: 'Info…', exact: true }).click()
  assert.equal(await infoView().locator('.lo-ws-info-text').textContent(), projectInfo)
  await dismissInfo()
  await closeSwitcher()

  // Seed a busy workspace through the normal pane IPC; restoring only it gives us
  // a full live budget without repeatedly adding and laying out identical panes.
  await page().evaluate(async () => {
    const { state } = await window.review.load()
    const fill = Array.from({ length: 15 }, (_, index) => {
      const id = `budget-${index}`
      return { ...state.panes[0], id, session: id, label: `Budget ${index + 1}` }
    })
    await window.review.savePanes([...state.panes, ...fill], state.revision)
  })
  await fixture.relaunch()
  const budget = page().locator('#workspace-budget')
  await page().locator('#add-pane').click()
  await budget.getByText(/16 of 16 panes are running/).waitFor()
  await budget.getByRole('button', { name: /close/i }).click()
  await openSwitcher()
  const dormant = copiedWorkspaces.find(item => item.name === 'My workspace')!
  await search().fill('Quality checks copy')
  await switcher().getByRole('option', { name: /^My workspace/ }).click()
  await budget.getByText(/16 of 16 panes are running/).waitFor()
  assert.equal((await state()).activeWorkspaceId, copied.id)
  const start = budget.getByRole('button', { name: /sleep.*and open/i })
  assert(await budget.getByRole('button', { name: /sleep.*open/i }).isDisabled())
  await budget.getByRole('checkbox', { name: /Review copy/ }).check()
  await start.click()
  await budget.waitFor({ state: 'hidden' })
  await workspace('My workspace')
  assert.deepEqual((await state()).liveWorkspaceIds, [dormant.id])
  await waitRole(await waitGuest(dormant.panes[0].id), 'admin')
  console.log('PASS live pane budget blocks additions and wakes an asleep workspace only after explicit sleep')

  const shellUrl = page().url()
  const beforeLink = await state()
  const existingGuest = await waitGuest(beforeLink.panes[0].id)
  await openSwitcher()
  await switcher().getByRole('button', { name: 'Info…', exact: true }).click()
  await infoView().getByRole('link', { name: infoUrl, exact: true }).click()
  await infoView().waitFor({ state: 'hidden' })
  await page().waitForFunction(() => window.review.load().then(({ state }) => state.panes.length === 2))
  const openedLink = (await state()).panes[1]
  assert.equal(openedLink.startUrl, infoUrl)
  await waitPath(await waitGuest(openedLink.id), '/workspace-info-preview')
  assert.equal(await waitGuest(beforeLink.panes[0].id), existingGuest)
  assert.equal(page().url(), shellUrl)
  console.log('PASS workspace info is plain text, survives relaunch and duplication, and its HTTP links open new panes')
}
