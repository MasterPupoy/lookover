import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { storedState } from '../src/shared/library'
import type { ExportPane, Workspace } from '../src/shared/model'
import { readLinkMenu } from './e2e-boundaries'

interface Fixture {
  page(): Page
  app(): ElectronApplication
  data: string
  base: string
  close(): Promise<void>
  launch(): Promise<void>
  guestIds(): Promise<number[]>
  guestValue(id: number, script: string): Promise<unknown>
  waitRole(id: number, role: string): Promise<void>
  pointer(index: number, selector: string, button?: 'left' | 'right'): Promise<void>
}

export async function proveSessions(fixture: Fixture): Promise<void> {
  const { page, app, data, base, close, launch, guestIds, guestValue, waitRole, pointer } = fixture
  const state = () => page().evaluate(async () => (await window.review.load()).state)
  const button = (name: string) => page().getByRole('button', { name, exact: true })
  const dialog = (id: string) => page().locator(`${id}:modal`)
  const owner = async (): Promise<Workspace> => {
    const current = await state()
    return current.workspaces.find(item => item.id === current.activeWorkspaceId)!
  }
  const pane = (id: string) => page().locator(`.pane[data-pane-id="${id}"]`)
  const guest = async (id: string): Promise<number> => {
    await page().waitForFunction(id => !!document.querySelector(`.pane[data-pane-id="${id}"] .pick:enabled`), id)
    return pane(id).locator('webview').evaluate(tag => (tag as Electron.WebviewTag).getWebContentsId())
  }
  const shotDir = '/tmp/lookover-sessions'
  await mkdir(shotDir, { recursive: true })
  const shot = (name: string) => page().screenshot({
    path: join(shotDir, `${name}.png`), mask: [page().locator('#export-path')], maskColor: '#141c29'
  })
  async function add(label: string, session?: { id: string } | { name: string }, picture = false) {
    await page().locator('#add-pane').click()
    await page().locator('#pane-label').fill(label)
    await page().locator('#pane-url').fill(`${base}/`)
    if (session && 'id' in session) await page().locator('#pane-session').selectOption(session.id)
    else if (session) await page().locator('#pane-session-name').fill(session.name)
    if (picture) await shot('01-add-pane-session-picker')
    await button('Save pane').click()
    await dialog('#pane-dialog').waitFor({ state: 'hidden' })
    const item = (await owner()).panes.find(pane => pane.label === label)!
    await guest(item.id)
    return item
  }
  async function navigate(id: string, path: string) {
    const url = pane(id).getByRole('textbox', { name: 'Page URL', exact: true })
    await url.fill(`${base}${path}`)
    await url.press('Enter')
    await page().waitForFunction(({ id, url }) => {
      const tag = document.querySelector<Electron.WebviewTag>(`.pane[data-pane-id="${id}"] webview`)
      return tag?.getURL() === url && !tag.isLoading()
    }, { id, url: `${base}${path.startsWith('/login?') ? '/' : path}` })
  }
  async function openLibrary() {
    await page().locator('#workspace-switcher-button').click()
    await button('Open Library').click()
  }
  async function sessions() {
    await page().locator('#workspace-switcher-button').click()
    await button('Sessions…').click()
  }
  async function dismissSessions() {
    await dialog('#workspace-sessions').getByRole('button', { name: 'Done', exact: true }).click()
    await button('Close Workspaces').click()
  }
  async function removePane(id: string) {
    if (await pane(id).evaluate(node => node.classList.contains('minimized'))) {
      await page().locator(`[data-pane-chip="${id}"]`).click()
      await page().waitForFunction(id => !document.querySelector(`.pane[data-pane-id="${id}"]`)?.classList.contains('minimized'), id)
    }
    await pane(id).locator('.pane-menu-toggle').click()
    page().once('dialog', confirm => confirm.accept())
    await pane(id).getByRole('button', { name: 'Remove', exact: true }).click()
    await pane(id).waitFor({ state: 'detached' })
  }
  const paneByUrl = async (path: string) => {
    await page().waitForFunction(url => window.review.load().then(({ state }) => state.panes.some(pane => pane.startUrl === url)), base + path)
    return (await owner()).panes.find(pane => pane.startUrl === base + path)!
  }
  const partitionRole = (sessionId: string) => app().evaluate(async ({ BrowserWindow }, { url, sessionId }) => {
    const probe = new BrowserWindow({ show: false, webPreferences: { partition: `persist:${sessionId}`, sandbox: true } })
    try {
      await probe.loadURL(url)
      return await probe.webContents.executeJavaScript('document.querySelector("#role")?.textContent') as string
    } finally { probe.destroy() }
  }, { url: `${base}/`, sessionId })

  const admin = await add('Admin review', { name: 'Admin login' })
  const viewer = await add('Viewer review', { name: 'Viewer login' })
  await navigate(admin.id, '/login?as=admin')
  await waitRole(await guest(admin.id), 'admin')
  await waitRole(await guest(viewer.id), 'anonymous')
  await navigate(viewer.id, '/login?as=viewer')
  await waitRole(await guest(viewer.id), 'viewer')
  const audit = await add('Audit tab', { id: admin.session }, true)
  await waitRole(await guest(audit.id), 'admin')
  assert.equal(audit.session, admin.session)
  console.log('PASS Add pane can join a named session and reuse its sign-in')
  await close(); await launch()
  await waitRole(await guest(admin.id), 'admin')
  await waitRole(await guest(viewer.id), 'viewer')
  await waitRole(await guest(audit.id), 'admin')
  assert.notEqual(admin.session, viewer.session)
  assert.deepEqual((await owner()).sessions.map(session => session.name), ['Admin login', 'Viewer login'])
  console.log('PASS two named sessions isolate logins in one workspace and both survive relaunch')

  const adminGuest = await guest(admin.id)
  const auditGuest = await guest(audit.id)
  await pane(admin.id).getByRole('combobox', { name: 'Viewport width' }).selectOption('390')
  await pane(admin.id).locator('.pane-menu-toggle').click()
  await pane(admin.id).getByRole('button', { name: 'Edit', exact: true }).click()
  await page().locator('#pane-context').fill('Compare the sample reports')
  await button('Save pane').click()
  await dialog('#pane-dialog').waitFor({ state: 'hidden' })
  await navigate(admin.id, '/reports/current')
  await guestValue(adminGuest, 'window.sessionProof = "Original guest still live"')
  await pane(admin.id).locator('.pane-menu-toggle').click()
  await button('Open copy in session ▸').click()
  const destinations = pane(admin.id).locator('.pane-session-options')
  assert.equal(await destinations.getByRole('button', { name: 'Admin login', exact: true }).count(), 0)
  await shot('02-open-copy-in-session')
  await destinations.getByRole('button', { name: 'Viewer login', exact: true }).click()
  const copy = await paneByUrl('/reports/current')
  assert.equal(copy.width, 390)
  assert.equal(copy.context, 'Compare the sample reports')
  assert.equal(copy.session, viewer.session)
  const [originalTile, copyTile] = await Promise.all([pane(admin.id).boundingBox(), pane(copy.id).boundingBox()])
  assert(originalTile && copyTile)
  assert((copyTile.x === originalTile.x && copyTile.y > originalTile.y) ||
    (copyTile.y === originalTile.y && copyTile.x > originalTile.x), 'The copy should tile beside its source when there is room')
  await waitRole(await guest(copy.id), 'viewer')
  assert.equal(await guest(admin.id), adminGuest)
  assert.equal(await guestValue(adminGuest, 'window.sessionProof'), 'Original guest still live')
  assert.equal(await guestValue(adminGuest, 'location.href'), `${base}/reports/current`)
  await waitRole(adminGuest, 'admin')
  console.log('PASS Open copy in session uses the target login and leaves the source URL and live document unchanged')

  await page().locator(`[data-pane-chip="${admin.id}"]`).click()
  await openLibrary()
  await button('+ Save current page as a link').click()
  await page().getByRole('textbox', { name: 'Link label' }).fill('Sample report')
  await button('Save link').click()
  await button('Link menu for Sample report').click()
  await dialog('#saved-link-session').getByRole('combobox').selectOption(viewer.session)
  await button('Save link session').click()
  await dialog('#saved-link-session').waitFor({ state: 'hidden' })
  await button('Sample report').click()
  await page().waitForFunction(() => window.review.load().then(({ state }) => state.panes.some(pane => pane.label === 'Sample report')))
  const bookmarked = (await owner()).panes.find(pane => pane.label === 'Sample report')!
  assert.equal(bookmarked.session, viewer.session)
  await waitRole(await guest(bookmarked.id), 'viewer')
  console.log('PASS a saved link can be assigned a session by mouse and opens with its sign-in')

  await page().locator(`[data-pane-chip="${admin.id}"]`).click()
  const rightClick = async () => pointer((await guestIds()).indexOf(adminGuest), '#new-pane', 'right')
  await readLinkMenu(app(), rightClick, ['Open in session', 'Viewer login'])
  const linked = await paneByUrl('/linked')
  assert.equal(linked.session, viewer.session)
  await waitRole(await guest(linked.id), 'viewer')
  await readLinkMenu(app(), rightClick, ['Open in session', 'New session…'])
  await page().locator('#new-link-session-name').fill('Temporary login')
  await button('Open in new session').click()
  await dialog('#new-link-session').waitFor({ state: 'hidden' })
  const afterNew = await owner()
  const temporary = afterNew.sessions.find(session => session.name === 'Temporary login')!
  const temporaryPane = afterNew.panes.find(pane => pane.session === temporary.id)!
  await waitRole(await guest(temporaryPane.id), 'anonymous')
  console.log('PASS right-click Open in session opens a link in either a selected session or a new isolated session')

  await sessions()
  await shot('04-sessions-dialog')
  assert(await button('Remove Admin login…').isDisabled())
  const refusal = await page().evaluate(async id => {
    const { state } = await window.review.load()
    const update = (command: Parameters<typeof window.review.changeWorkspace>[0]) => window.review.changeWorkspace(command, state.revision)
    const attempts = await Promise.allSettled([
      update({ kind: 'removeSession', workspaceId: state.activeWorkspaceId, id, clearData: true }),
      window.review.savePanes(state.panes.map(pane => pane.session === id ? { ...pane, session: state.panes.find(item => item.session !== id)!.session } : pane), state.revision),
      window.review.savePanes([...state.panes, { ...state.panes[0], id: 'unowned-session', session: 'not-in-workspace' }], state.revision)
    ])
    return attempts.map(item => item.status === 'rejected' ? String(item.reason) : '')
  }, admin.session)
  assert.match(refusal[0], /Remove all panes/)
  assert.match(refusal[1], /existing pane cannot change/)
  assert.match(refusal[2], /Session no longer exists in this workspace/)
  console.log('PASS sessions in use cannot be removed and pane partitions cannot be swapped or assigned outside the workspace')
  await button('Edit Admin login').click()
  await dialog('#workspace-edit-session').getByRole('textbox').fill('Release admins')
  await dialog('#workspace-edit-session').getByRole('combobox').selectOption('#7fdcaa')
  await button('Save session').click()
  await dialog('#workspace-edit-session').waitFor({ state: 'hidden' })
  await dismissSessions()
  for (const id of [admin.id, audit.id]) {
    assert.equal(await pane(id).evaluate(node => getComputedStyle(node).getPropertyValue('--role-colour')), '#7fdcaa')
    assert.equal(await page().locator(`[data-pane-chip="${id}"]`).evaluate(node => getComputedStyle(node).getPropertyValue('--role-colour')), '#7fdcaa')
  }
  assert.equal(await pane(viewer.id).evaluate(node => getComputedStyle(node).getPropertyValue('--role-colour')), '#ffb37a')
  assert.equal(await guest(admin.id), adminGuest)
  assert.equal(await guest(audit.id), auditGuest)
  assert.equal(await guestValue(adminGuest, 'window.sessionProof'), 'Original guest still live')
  console.log('PASS renaming and recolouring a session updates all its panes without reloading them')

  await page().locator('#general-note').click()
  await page().locator('#general-pane').selectOption(admin.id)
  await page().locator('#general-text').fill('Compare the release view')
  await button('Save general note').click()
  await dialog('#general-dialog').waitFor({ state: 'hidden' })
  await page().locator('#copy-agent').click()
  await page().waitForFunction(() => window.review.load().then(({ state }) => !!state.lastExport))
  const exportDir = (await state()).lastExport!
  const json = await readFile(join(exportDir, 'findings.json'), 'utf8')
  const { panes } = JSON.parse(json) as { panes: ExportPane[] }
  assert.deepEqual(panes.map(pane => pane.sessionName), ['Release admins'])
  const markdown = await readFile(join(exportDir, 'findings.md'), 'utf8')
  const clipboard = await app().evaluate(({ clipboard }) => clipboard.readText())
  for (const text of [json, markdown, clipboard]) {
    assert(text.includes('Release admins'))
    assert(!text.includes(admin.session))
  }
  console.log('PASS export and Copy for agent include named sessions without browser partition keys')

  await page().locator(`[data-pane-chip="${temporaryPane.id}"]`).click()
  await navigate(temporaryPane.id, '/login?as=viewer')
  await waitRole(await guest(temporaryPane.id), 'viewer')
  await removePane(temporaryPane.id)
  assert.equal(await partitionRole(temporary.id), 'viewer', 'Removing only the pane must leave its sign-in intact')
  await sessions()
  await button('Remove Temporary login…').click()
  const remove = dialog('#workspace-remove-session')
  await remove.getByText(/signs you out/).waitFor()
  await shot('05-remove-session-confirmation')
  await button('Remove session').click()
  await remove.waitFor({ state: 'hidden' })
  await dismissSessions()
  assert.equal(await partitionRole(temporary.id), 'anonymous', 'The removed partition itself must be signed out')
  const replacement = await add('Temporary tab', { name: 'Temporary login' })
  assert.notEqual(replacement.session, temporary.id)
  await waitRole(await guest(replacement.id), 'anonymous')
  console.log('PASS removing an unused session clears its original partition and reusing its name starts signed out')
  await removePane(replacement.id)

  const source = await owner()
  await openLibrary()
  await button(`Manage ${source.name}`).click()
  await dialog('#workspace-manage').getByRole('button', { name: 'Duplicate', exact: true }).click()
  await dialog('#workspace-duplicate').getByRole('textbox', { name: 'Workspace name' }).fill('Session duplicate')
  await dialog('#workspace-duplicate').getByRole('button', { name: 'Duplicate', exact: true }).click()
  await dialog('#workspace-duplicate').waitFor({ state: 'hidden' })
  await button('Manage Session duplicate').click()
  await button('Sessions…').click()
  assert(await button('Remove Release admins…').isDisabled(), 'A sleeping workspace still counts its saved panes')
  await dialog('#workspace-sessions').getByRole('button', { name: 'Done', exact: true }).click()
  await button('Session duplicate').click()
  for (const pane of (await owner()).panes.filter(pane => pane.session === admin.session)) await removePane(pane.id)
  await sessions()
  await button('Remove Release admins…').click()
  await remove.getByText(/workspace only/).waitFor()
  await shot('06-remove-shared-session-confirmation')
  await button('Remove session').click()
  await remove.waitFor({ state: 'hidden' })
  await dismissSessions()
  assert(!(await owner()).sessions.some(session => session.id === admin.session))
  assert.equal(await partitionRole(admin.session), 'admin')
  await page().locator('#workspace-switcher-button').click()
  await page().getByRole('option', { name: new RegExp(`^${source.name}`) }).click()
  await waitRole(await guest(admin.id), 'admin')
  console.log('PASS removing an unused shared session keeps the source workspace signed in')

  const before = storedState(await state())
  await close()
  await writeFile(join(data, 'state.json'), JSON.stringify({ ...before, workspaces: before.workspaces.map(({ sessions, ...workspace }) => ({
    ...workspace, links: workspace.links.map(({ session: _session, ...link }) => link),
    panes: workspace.panes.map(pane => ({ ...pane, colour: sessions.find(session => session.id === pane.session)!.colour }))
  })) }))
  await launch()
  const migrated = await owner()
  assert(migrated.sessions.some(session => session.id === admin.session && session.name === 'Admin review' && session.colour === '#7fdcaa'))
  const firstViewer = before.workspaces.find(workspace => workspace.id === source.id)!.panes.find(pane => pane.session === viewer.session)!
  assert.notEqual(firstViewer.id, viewer.id, 'The first pane for a partition need not be the pane it was created for')
  assert(migrated.sessions.some(session => session.id === viewer.session && session.name === firstViewer.label && session.colour === '#ffb37a'))
  await waitRole(await guest(admin.id), 'admin')
  await waitRole(await guest(viewer.id), 'viewer')
  await waitRole(await guest(audit.id), 'admin')
  const saved = JSON.parse(await readFile(join(data, 'state.json'), 'utf8')) as { workspaces: Workspace[] }
  assert.deepEqual(saved.workspaces[0].sessions, migrated.sessions)
  console.log('PASS legacy workspace sessions migrate on relaunch without signing out or changing partition keys')
}
