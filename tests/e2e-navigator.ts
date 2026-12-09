import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { ElectronApplication, Locator, Page } from 'playwright'
import type { AppState } from '../src/shared/model'

interface Fixture {
  page(): Page
  app(): ElectronApplication
  data: string
  base: string
  addPaneAt(label: string, url: string): Promise<void>
  guestIds(): Promise<number[]>
  guestValue(id: number, script: string): Promise<unknown>
  waitRole(id: number, role: string): Promise<void>
  annotate(index: number, selector: string, note: string): Promise<void>
  paneMenu(index: number, action: string): Promise<void>
  close(): Promise<void>
  launch(): Promise<void>
}

const shots = '/tmp/lookover-navigator'

async function eventually(check: () => Promise<void>, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    try { return await check() } catch (error) {
      if (Date.now() > deadline) throw error
      await delay(50)
    }
  }
}

export async function proveNavigator(f: Fixture): Promise<void> {
  const { page, base } = f
  await mkdir(shots, { recursive: true })
  const state = (): Promise<AppState> => page().evaluate(() => window.review.load().then(({ state }) => state))
  const loc = (selector: string) => page().locator(selector)
  const button = (name: string, scope: Page | Locator = page()) => scope.getByRole('button', { name, exact: true })
  // The rail's export path is masked only where it can be seen: a mask is painted over the element's box even when the
  // Navigator covers it.
  const shot = async (name: string) => {
    const mask = (await nav.isVisible()) ? [] : [loc('#export-path')]
    await page().screenshot({ path: join(shots, `${name}.png`), mask, maskColor: '#141d29' })
  }
  // Rebound after the relaunch, which opens a new window.
  let nav = loc('#navigator')
  let tree = nav.getByRole('tree', { name: 'Workspaces, panes and findings' })
  let detail = loc('#navigator-detail')
  const item = (name: string) => tree.getByRole('treeitem', { name, exact: true })
  const rows = () => tree.getByRole('treeitem').evaluateAll(items => items.map(node =>
    `${'  '.repeat(Number(node.getAttribute('aria-level')) - 1)}${node.getAttribute('aria-label')}${node.getAttribute('aria-description') ? ` (${node.getAttribute('aria-description')})` : ''}`))
  const focusedRow = () => page().evaluate(() => document.activeElement?.getAttribute('role') === 'treeitem' ? document.activeElement.getAttribute('aria-label') : null)
  const openNavigator = async () => {
    await loc('#open-navigator').click()
    await nav.waitFor()
  }
  const closeNavigator = async () => {
    await button('Close Navigator', nav).click()
    await nav.waitFor({ state: 'hidden' })
  }
  // Nothing from the rail or the panes paints above the open Navigator: the topmost element at their centres is inside it.
  const assertCovers = async () => {
    for (const target of [loc('#export-path'), loc('webview').first()]) {
      const box = await target.boundingBox()
      assert(box, 'The covered element has a box')
      const inside = await page().evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#navigator')),
        [box.x + box.width / 2, box.y + box.height / 2])
      assert.equal(inside, true, 'The Navigator is topmost over the rail and panes')
    }
  }
  // Click a node's own row: an expanded item's box also holds its children.
  const pick = (name: string) => item(name).locator(':scope > .navigator-row').click()
  const toggle = (name: string) => item(name).locator(':scope > .navigator-row > .navigator-toggle').click()
  const general = async (text: string, paneIndex?: number) => {
    if (paneIndex === undefined) await loc('#general-note').click()
    else await f.paneMenu(paneIndex, 'Note on this pane')
    await loc('#general-text').fill(text)
    await button('Save general note').click()
    await loc('#general-dialog').waitFor({ state: 'hidden' })
  }

  // A workspace with an element finding, a pane note, a workspace note and a note whose pane is removed.
  await f.addPaneAt('Admin fixture', `${base}/login?as=admin`)
  await f.addPaneAt('Viewer fixture', `${base}/login?as=viewer`)
  const [adminId, viewerId] = await f.guestIds()
  await f.waitRole(adminId, 'admin')
  await f.waitRole(viewerId, 'viewer')
  await f.annotate(0, '#action', 'Primary action label is vague')
  await general('Viewer banner overlaps the menu', 1)
  await general('Empty state copy is unclear')
  await f.addPaneAt('Scratch fixture', base)
  await general('Scratch note kept after removal', 2)
  page().once('dialog', dialog => dialog.accept())
  await f.paneMenu(2, 'Remove')
  await page().waitForFunction(() => document.querySelectorAll('webview').length === 2)
  await eventually(async () => assert.equal((await state()).findings.length, 4))
  const [element, viewerNote, workspaceNote, removedNote] = (await state()).findings.map(item => item.id)
  // Mark one finding sent through the rail so the status filter has something to separate.
  await loc(`#queue .finding[data-finding-id="${workspaceNote}"] input[type=checkbox]`).check()
  await loc('#copy-agent').click()
  await eventually(async () => assert((await state()).findings.find(item => item.id === workspaceNote)!.sentAt))
  const workspaceName = (await state()).workspaces[0].name

  // Live guests must stay the same documents, elements and positions however the Navigator is used.
  await f.guestValue(adminId, 'window.navigatorMarker = "admin page"; document.querySelector("#action").click()')
  await f.guestValue(viewerId, 'window.navigatorMarker = "viewer page"')
  await page().evaluate(() => document.querySelectorAll('webview').forEach((node, index) => { (node as HTMLElement).dataset.navigatorProof = String(index) }))
  const placement = () => page().evaluate(() => [...document.querySelectorAll<HTMLElement>('webview')].map(node =>
    `${node.dataset.navigatorProof}:${node.parentElement?.className}:${node.closest('.pane')?.parentElement?.id}:${getComputedStyle(node).display}`))
  const placed = await placement()
  assert.equal(placed.length, 2)
  assert(placed.every(entry => !entry.endsWith(':none')))
  const guestsUnchanged = async () => {
    assert.deepEqual(await f.guestIds(), [adminId, viewerId])
    assert.equal(await f.guestValue(adminId, 'window.navigatorMarker + ":" + window.clicks'), 'admin page:1')
    assert.equal(await f.guestValue(viewerId, 'window.navigatorMarker'), 'viewer page')
    assert.deepEqual(await placement(), placed, 'Webviews keep their element, parent and display')
  }
  await guestsUnchanged()

  await openNavigator()
  assert.equal(await page().evaluate(() => document.activeElement?.closest('[role=tree]')?.id), 'navigator-tree', 'Opening focuses the tree')
  assert.equal(await item(workspaceName).getAttribute('aria-selected'), 'true')
  assert.deepEqual(await rows(), [
    `${workspaceName} (4 findings)`,
    '  Admin fixture (1 finding)',
    '  Viewer fixture (1 finding)',
    '  Workspace notes (1 finding)',
    '  Removed panes (1 finding)'
  ])
  await detail.getByRole('heading', { name: workspaceName, exact: true }).waitFor()
  await detail.getByText('4 active · 3 unsent · 0 archived').waitFor()
  await button('Info…', detail).click()
  await loc('#workspace-info').waitFor()
  await button('Done', loc('#workspace-info')).click()
  await loc('#workspace-info').waitFor({ state: 'detached' })
  assert.equal(await nav.isVisible(), true, 'Library dialogs open over the Navigator and return to it')
  await toggle('Admin fixture')
  await toggle('Removed panes')
  assert.deepEqual((await rows()).slice(1), [
    '  Admin fixture (1 finding)',
    '    Primary action label is vague',
    '  Viewer fixture (1 finding)',
    '  Workspace notes (1 finding)',
    '  Removed panes (1 finding)',
    '    Scratch note kept after removal'
  ])
  await assertCovers()
  await shot('01-tree')
  console.log('PASS Navigator opens by mouse from the app bar and nests workspace, panes, workspace notes and removed panes with counts')

  // The finding card: full note, readable screenshot, page facts and the same actions as the rail.
  await pick('Primary action label is vague')
  const card = detail.locator(`.navigator-card[data-finding-id="${element}"]`)
  await card.getByRole('heading', { name: 'Admin fixture', exact: true }).waitFor()
  await card.getByText('Primary action label is vague', { exact: true }).waitFor()
  await card.locator('dd', { hasText: `${base}/` }).first().waitFor()
  await card.locator('dd', { hasText: '#action' }).waitFor()
  const image = card.getByRole('button', { name: 'View full screenshot for Admin fixture button' }).locator('img')
  await eventually(async () => assert((await image.evaluate(node => (node as HTMLImageElement).naturalWidth)) > 0))
  assert((await image.boundingBox())!.width > 300, 'The detail card shows a readable screenshot, not a thumbnail')
  await card.getByRole('button', { name: 'View full screenshot for Admin fixture button' }).click()
  await loc('#screenshot-dialog').waitFor()
  await loc('#screenshot-dialog').getByRole('button', { name: 'Close screenshot' }).click()
  await loc('#screenshot-dialog').waitFor({ state: 'hidden' })
  assert.equal(await nav.isVisible(), true)

  await card.getByRole('button', { name: 'Tags for Admin fixture' }).click()
  const picker = loc('#tag-picker')
  await picker.getByRole('searchbox', { name: 'Find or create a tag' }).fill('severity:high')
  await button('Create “severity:high”', picker).click()
  await picker.getByRole('checkbox', { name: 'severity:high', exact: true }).and(page().locator(':checked')).waitFor()
  await button('Done', picker).click()
  await card.locator('.tag-chips .tag-chip', { hasText: 'severity:high' }).waitFor()
  await item('Primary action label is vague').locator('.tag-chip', { hasText: 'severity:high' }).waitFor()
  await loc(`#queue .finding[data-finding-id="${element}"] .tag-chip`).filter({ hasText: 'severity:high' }).waitFor()

  await card.getByRole('button', { name: 'Add link to Admin fixture' }).click()
  await loc('#link-dialog').waitFor()
  await loc('#link-url').fill('https://tracker.example.test/issues/42')
  await loc('#link-label').fill('Tracker 42')
  await button('Add link', loc('#link-dialog')).click()
  await loc('#link-dialog').waitFor({ state: 'hidden' })
  await button('Tracker 42', card).click({ button: 'right' })
  const linkMenu = loc('#link-menu')
  await linkMenu.waitFor()
  await button('Copy link', linkMenu).click()
  await eventually(async () => assert.equal(await f.app().evaluate(({ clipboard }) => clipboard.readText()), 'https://tracker.example.test/issues/42'))
  await linkMenu.waitFor({ state: 'hidden' })

  await button('Edit note', card).click()
  await loc('#note-text').fill('Primary action label is vague; use "Approve order"')
  await loc('#note-dialog').getByRole('button', { name: 'Save note', exact: true }).click()
  await loc('#note-dialog').waitFor({ state: 'hidden' })
  await card.getByText('Primary action label is vague; use "Approve order"', { exact: true }).waitFor()
  await eventually(async () => assert.equal((await state()).findings.find(item => item.id === element)!.note, 'Primary action label is vague; use "Approve order"'))
  await assertCovers()
  await shot('02-finding-card')
  console.log('PASS finding card shows the full note, a readable screenshot, URL and selector; tag, link and note edits use the rail actions')

  await button('Archive', card).click()
  await detail.getByText('The selected item is hidden by the current filters.').waitFor()
  await nav.getByRole('combobox', { name: 'Archive filter' }).selectOption('archived')
  await eventually(async () => assert.deepEqual(await rows(), [`${workspaceName} (1 finding)`, '  Admin fixture (1 finding)', '    Primary action label is vague; use "Approve order"']))
  await card.locator('[data-stage=archived]').waitFor()
  await card.locator('summary', { hasText: 'History (1)' }).click()
  await card.locator('.agent-history li').first().waitFor()
  await button('Restore', card).click()
  await eventually(async () => assert.equal((await state()).findings.find(item => item.id === element)!.archivedAt, undefined))
  await detail.getByText('The selected item is hidden by the current filters.').waitFor()
  await nav.getByRole('combobox', { name: 'Archive filter' }).selectOption('active')
  await card.locator('summary', { hasText: 'History (2)' }).waitFor()
  assert.equal(await card.locator('details.agent-history').evaluate(node => (node as HTMLDetailsElement).open), true, 'History stays open across refreshes')
  console.log('PASS archive and restore from the card match the rail, and the card shows agent state and history')

  // Filters: status and tags prune the tree and recount, with pane and workspace tags included.
  await nav.getByRole('combobox', { name: 'Status filter' }).selectOption('sent')
  await eventually(async () => assert.deepEqual(await rows(), [`${workspaceName} (1 finding)`, '  Workspace notes (1 finding)']))
  await nav.getByRole('combobox', { name: 'Status filter' }).selectOption('unsent')
  await eventually(async () => assert.equal((await rows())[0], `${workspaceName} (3 findings)`))
  await nav.getByRole('combobox', { name: 'Status filter' }).selectOption('all')
  await button('Filter by tag', nav).click()
  let filter = loc('#tag-filter')
  await filter.getByRole('checkbox', { name: 'severity:high', exact: true }).check()
  await button('Done', filter).click()
  await eventually(async () => assert.deepEqual(await rows(), [`${workspaceName} (1 finding)`, '  Admin fixture (1 finding)', '    Primary action label is vague; use "Approve order"']))
  await button('Remove tag filter severity:high', nav).waitFor()
  await shot('03-tag-filter')
  await button('Remove tag filter severity:high', nav).click()
  await eventually(async () => assert.equal((await rows())[0], `${workspaceName} (4 findings)`))
  await pick('Viewer fixture')
  await detail.getByRole('heading', { name: 'Viewer fixture', exact: true }).waitFor()
  await detail.locator('dd', { hasText: `${base}/` }).last().waitFor()
  await detail.locator('dd').filter({ hasText: / · (Blue|Orange|Purple|Green|Pink|Yellow)$/ }).waitFor()
  await button('Tags for Viewer fixture', detail).click()
  await picker.getByRole('searchbox', { name: 'Find or create a tag' }).fill('env:staging')
  await button('Create “env:staging”', picker).click()
  await picker.getByRole('checkbox', { name: 'env:staging', exact: true }).and(page().locator(':checked')).waitFor()
  await button('Done', picker).click()
  await button('Filter by tag', nav).click()
  await filter.getByRole('checkbox', { name: 'env:staging', exact: true }).check()
  await button('Done', filter).click()
  await eventually(async () => assert.deepEqual(await rows(), [`${workspaceName} (1 finding)`, '  Viewer fixture (1 finding)']))
  await button('Remove tag filter env:staging', nav).click()
  console.log('PASS status and tag filters prune the tree and recount; a pane tag matches the findings under that pane')

  // The pane card lists its findings; choosing one selects it in the tree.
  await detail.getByRole('button', { name: 'Viewer banner overlaps the menu · note' }).click()
  await detail.locator(`.navigator-card[data-finding-id="${viewerNote}"]`).waitFor()
  assert.equal(await item('Viewer banner overlaps the menu').getAttribute('aria-selected'), 'true')
  assert.equal(await detail.getByRole('button', { name: 'Locate' }).count(), 0, 'General notes have no Locate')
  await pick('Scratch note kept after removal')
  await detail.locator(`.navigator-card[data-finding-id="${removedNote}"]`).waitFor()
  assert.equal(await button('Go to pane', detail).count(), 0, 'A removed pane has no Go to pane')
  await closeNavigator()
  await guestsUnchanged()

  // Keyboard works only while the tree has focus; Escape closes the Navigator.
  await openNavigator()
  assert.equal(await focusedRow(), 'Scratch note kept after removal')
  await page().keyboard.press('Home')
  assert.equal(await focusedRow(), workspaceName)
  await page().keyboard.press('ArrowDown')
  assert.equal(await focusedRow(), 'Admin fixture')
  await page().keyboard.press('ArrowLeft')
  assert.equal(await item('Admin fixture').getAttribute('aria-expanded'), 'false')
  await page().keyboard.press('ArrowRight')
  assert.equal(await item('Admin fixture').getAttribute('aria-expanded'), 'true')
  await page().keyboard.press('ArrowRight')
  assert.equal(await focusedRow(), 'Primary action label is vague; use "Approve order"')
  await page().keyboard.press('ArrowLeft')
  assert.equal(await focusedRow(), 'Admin fixture')
  await page().keyboard.press('End')
  assert.equal(await focusedRow(), 'Scratch note kept after removal')
  await page().keyboard.press('ArrowUp')
  assert.equal(await focusedRow(), 'Removed panes')
  await page().keyboard.press('Enter')
  await detail.getByRole('heading', { name: 'Removed panes', exact: true }).waitFor()
  await button('Filter by tag', nav).focus()
  await page().keyboard.press('End')
  assert.equal(await tree.locator('[role=treeitem][tabindex="0"]').getAttribute('aria-label'), 'Removed panes', 'Tree keys act only while the tree has focus')
  await page().keyboard.press('Escape')
  await nav.waitFor({ state: 'hidden' })
  await guestsUnchanged()
  console.log('PASS tree keys move, expand, collapse and select only while the tree has focus; Escape closes the Navigator')

  // Go to pane restores a parked pane; Locate closes the Navigator and reports on the rail card.
  await f.paneMenu(1, 'Park')
  await eventually(async () => assert.equal((await state()).tiling.current, (await state()).panes[0].id))
  await openNavigator()
  await pick('Viewer fixture')
  await button('Go to pane', detail).click()
  await nav.waitFor({ state: 'hidden' })
  await eventually(async () => assert.equal((await state()).tiling.current, (await state()).panes[1].id))
  await loc('.pane:not(.minimized)').nth(1).waitFor()
  await guestsUnchanged()
  await loc('#toggle-findings').click()
  await loc('#findings-sidebar').waitFor({ state: 'hidden' })
  await openNavigator()
  await pick('Primary action label is vague; use "Approve order"')
  await button('Locate', detail).click()
  await nav.waitFor({ state: 'hidden' })
  await loc('#findings-sidebar').waitFor()
  await loc(`#queue .finding[data-finding-id="${element}"] .locate-message`).filter({ hasText: 'Admin fixture: Located exactly.' }).waitFor()
  assert.equal(await f.guestValue(adminId, `!!Array.from(document.documentElement.children).find(node => getComputedStyle(node).borderTopColor === 'rgb(237, 75, 22)')`), true)
  await guestsUnchanged()
  await shot('04-locate')
  console.log('PASS Go to pane restores a parked pane and Locate reveals the rail card, both after closing the Navigator, with the same live guests')

  // The switcher footer opens it too.
  await loc('#workspace-switcher-button').click()
  await button('Navigator', loc('#workspace-switcher')).click()
  await nav.waitFor()
  assert.equal(await loc('#workspace-switcher').count(), 0)
  // Leave a filter, expansion and selection behind; all of them are view state.
  await nav.getByRole('combobox', { name: 'Status filter' }).selectOption('unsent')
  await pick('Admin fixture')
  assert.equal(await item('Admin fixture').getAttribute('aria-expanded'), 'true')
  await page().keyboard.press('Escape')
  await nav.waitFor({ state: 'hidden' })
  console.log('PASS the workspace switcher footer opens the Navigator')

  // Large state: 50 more workspaces in nested folders with 300 findings stay responsive.
  const before = await state()
  await f.close()
  const stored = JSON.parse(await readFile(join(f.data, 'state.json'), 'utf8'))
  const seedTag = randomUUID()
  stored.tagRegistry.tags.push({ id: seedTag, namespaceId: null, name: 'seeded' })
  const parent = randomUUID()
  stored.folders.push({ id: parent, name: 'Seeded clients', parentId: null })
  const folders = Array.from({ length: 5 }, (_, index) => ({ id: randomUUID(), name: `Seed folder ${index + 1}`, parentId: parent }))
  stored.folders.push(...folders)
  for (let index = 0; index < 50; index++) {
    const session = randomUUID()
    const panes = Array.from({ length: 4 }, (_, number) => ({
      id: randomUUID(), label: `Seed pane ${number + 1}`, startUrl: `${base}/?seed=${index}-${number}`, session, width: 'fill', context: ''
    }))
    const workspace = {
      id: randomUUID(), name: `Seed workspace ${String(index + 1).padStart(2, '0')}`, folderId: folders[index % 5].id,
      tiling: { root: null, current: null, maximised: null }, lastOpenedAt: null, links: [], info: '',
      panes, sessions: [{ id: session, name: 'Seed session', colour: '#82bdff' }]
    }
    stored.workspaces.push(workspace)
    for (let number = 0; number < 6; number++) {
      stored.findings.push({
        kind: 'general', id: randomUUID(), workspaceId: workspace.id, paneId: number < 5 ? panes[number % 4].id : undefined,
        note: `Seed note ${index + 1}.${number + 1}`, timestamp: new Date(Date.UTC(2026, 10, 1, 0, index * 6 + number)).toISOString(),
        ...(number % 3 === 0 ? { tags: [seedTag] } : {})
      })
    }
  }
  await writeFile(join(f.data, 'state.json'), JSON.stringify(stored))
  await f.launch()
  nav = loc('#navigator')
  tree = nav.getByRole('tree', { name: 'Workspaces, panes and findings' })
  detail = loc('#navigator-detail')
  filter = loc('#tag-filter')
  const seeded = await state()
  assert.equal(seeded.workspaces.length, before.workspaces.length + 50)
  assert.equal(seeded.findings.length, before.findings.length + 300)
  let started = Date.now()
  await openNavigator()
  const openMs = Date.now() - started
  assert(Number(await nav.getAttribute('data-render-ms')) < 150, 'Building and rendering the tree stays fast')
  assert((await tree.getByRole('treeitem').count()) < 20, 'Only expanded nodes render rows')
  assert.equal(await nav.getByRole('combobox', { name: 'Status filter' }).inputValue(), 'all')
  assert.equal(await nav.getByRole('combobox', { name: 'Archive filter' }).inputValue(), 'active')
  assert.equal(await item(workspaceName).getAttribute('aria-selected'), 'true')
  assert.equal(await item('Admin fixture').getAttribute('aria-expanded'), 'false')
  assert.equal(await item('Removed panes').getAttribute('aria-expanded'), 'false')
  console.log('PASS Navigator expansion, selection and filters reset on relaunch')
  assert.equal(await item('Seeded clients').getAttribute('aria-description'), '300 findings')
  started = Date.now()
  await toggle('Seeded clients')
  await toggle('Seed folder 3')
  await toggle('Seed workspace 03')
  await item('Seed pane 1').waitFor()
  const expandMs = Date.now() - started
  assert.equal(await item('Seed workspace 03').getAttribute('aria-description'), '6 findings')
  started = Date.now()
  await button('Filter by tag', nav).click()
  await filter.getByRole('checkbox', { name: 'seeded', exact: true }).check()
  await button('Done', filter).click()
  await eventually(async () => assert.equal(await item('Seeded clients').getAttribute('aria-description'), '100 findings'))
  const filterMs = Date.now() - started
  assert(Number(await nav.getAttribute('data-render-ms')) < 150)
  assert(openMs < 1500 && expandMs < 1500 && filterMs < 2500, `Navigator stays responsive (open ${openMs} ms, expand ${expandMs} ms, filter ${filterMs} ms)`)
  console.log(`Navigator timings with ${seeded.workspaces.length} workspaces and ${seeded.findings.length} findings: open ${openMs} ms, expand three levels ${expandMs} ms, tag filter ${filterMs} ms, last render ${await nav.getAttribute('data-render-ms')} ms`)
  await shot('05-large-state')
  await button('Remove tag filter seeded', nav).click()
  console.log('PASS Navigator stays responsive with 51 workspaces and 304 findings, rendering only expanded nodes')

  // Go to pane in another workspace opens that workspace first.
  await pick('Seed pane 2')
  await button('Go to pane', detail).click()
  await nav.waitFor({ state: 'hidden' })
  const target = seeded.workspaces.find(item => item.name === 'Seed workspace 03')!
  await eventually(async () => {
    const current = await state()
    assert.equal(current.activeWorkspaceId, target.id)
    assert.equal(current.tiling.current, target.panes[1].id)
  }, 10000)
  await loc('#workspace-name').filter({ hasText: 'Seed workspace 03' }).waitFor()
  console.log('PASS Go to pane in another workspace opens that workspace and focuses the pane')
}
