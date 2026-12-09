import assert from 'node:assert/strict'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { ElectronApplication, Page } from 'playwright'
import type { Finding } from '../src/shared/model'
import { assertCaptureProtocol, readLinkMenu } from './e2e-boundaries'

type Fixture = {
  app: ElectronApplication
  page: Page
  origin: string
  data: string
  guest: (script: string) => Promise<unknown>
  pointer: (selector: string, button?: 'left' | 'right') => Promise<void>
  annotate: (selector: string, note: string) => Promise<void>
  menu: (action: string) => Promise<void>
}

export async function proveReview({ app, page, origin, data, guest, pointer, annotate, menu }: Fixture): Promise<void> {
  const state = () => page.evaluate(async () => (await window.review.load()).state)
  const id = (await state()).panes[0].id
  const ready = async (pathname: string): Promise<void> => {
    await page.waitForFunction(url => {
      const view = document.querySelector('webview') as Electron.WebviewTag
      return view.getURL() === url && !view.isLoading() && !document.querySelector<HTMLButtonElement>('.pick')!.disabled
    }, origin + pathname)
  }
  const navigate = async (pathname: string): Promise<void> => {
    const url = page.getByRole('textbox', { name: 'Page URL' })
    await url.fill(origin + pathname)
    await url.press('Enter')
    await ready(pathname)
  }

  const permissions = await guest('isSecureContext && typeof Notification === "function" && !!navigator.geolocation')
  assert.equal(permissions, true, 'Permission checks must run in a secure context with working APIs')
  await pointer('#fixture-permissions', 'left')
  await page.waitForFunction(async () => !!await (document.querySelector('webview') as Electron.WebviewTag)
    .executeJavaScript('window.fixturePermissions || null'))
  assert.deepEqual(await guest('window.fixturePermissions'), [1, 'denied', 'denied', 'denied'])
  console.log('PASS guests deny permission requests and permission queries in a secure context')

  assert.deepEqual(await readLinkMenu(app, () => pointer('#new-pane', 'right')), ['Open in new pane', 'Open in session', 'Open here', 'Open in system browser'])
  console.log('PASS native guest link menu offers new pane, session, here and system browser')

  const toolbar = page.locator('.pane-toolbar')
  const back = toolbar.getByRole('button', { name: 'Back', exact: true })
  const forward = toolbar.getByRole('button', { name: 'Forward', exact: true })
  const reload = toolbar.getByRole('button', { name: 'Reload', exact: true })
  assert(await back.isDisabled() && await forward.isDisabled() && await reload.isEnabled())
  await navigate('/proof/history')
  assert(await back.isEnabled() && await forward.isDisabled())
  await back.click()
  await ready('/proof')
  assert(await back.isDisabled() && await forward.isEnabled())
  await page.locator('#app-more').click()
  await page.locator('#toggle-zen').click()
  await back.waitFor({ state: 'hidden' })
  await menu('Forward')
  await ready('/proof/history')
  await page.locator('.pane-menu-toggle').click()
  const menuControls = page.locator('.pane-menu')
  assert(await menuControls.getByRole('button', { name: 'Back', exact: true }).isEnabled())
  assert(await menuControls.getByRole('button', { name: 'Forward', exact: true }).isDisabled())
  await guest('window.reloadMarker = true')
  await menuControls.getByRole('button', { name: 'Reload', exact: true }).click()
  await page.waitForFunction(async () => await (document.querySelector('webview') as Electron.WebviewTag)
    .executeJavaScript('document.readyState === "complete" && window.reloadMarker === undefined'))
  await page.locator('#exit-zen').click()
  await reload.waitFor()
  console.log('PASS pane history buttons track availability and back, forward and menu reload navigate')

  await guest('window.renameMarker = true')
  await menu('Edit')
  await page.locator('#pane-label').fill('Renamed fixture')
  await page.getByRole('button', { name: 'Save pane', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.pane-label')?.textContent === 'Renamed fixture')
  assert.equal(await guest('window.renameMarker'), true)
  console.log('PASS renaming a pane preserves its live guest document')

  await menu('Edit')
  await page.locator('#pane-url').fill(`${origin}/proof/saved`)
  await page.getByRole('button', { name: 'Save pane', exact: true }).click()
  await ready('/proof/saved')
  await navigate('/proof/ordinary')
  assert.equal((await state()).panes[0].startUrl, `${origin}/proof/saved`)

  const selectors = ['#fixture-input', '#fixture-textarea', '#fixture-form']
  for (const selector of selectors) await annotate(selector, `Capture ${selector}`)
  const captures = (await state()).findings
  assert.deepEqual(captures.map(finding => finding.kind === 'element' && [finding.selector, finding.text]), [
    ['#fixture-input', ''], ['#fixture-textarea', ''], ['#fixture-form', 'Fixture form label']
  ])
  assert(captures[0].kind === 'element')
  await assertCaptureProtocol(app, data, captures[0].screenshot)
  const card = (finding: Finding) => page.locator(`.finding[data-finding-id="${finding.id}"]`)
  const copies: string[] = []
  for (const finding of captures) {
    assert.equal(await card(finding).locator('.finding-status').textContent(), 'Not sent yet')
    await card(finding).getByRole('button', { name: 'Copy', exact: true }).click()
    let copy = ''
    const deadline = Date.now() + 3000
    while (!copy.includes(finding.note) && Date.now() < deadline) {
      copy = await app.evaluate(({ clipboard }) => clipboard.readText())
      if (!copy.includes(finding.note)) await delay(25)
    }
    assert(copy.includes(finding.note), 'Clipboard must contain the requested finding')
    copies.push(copy)
  }
  await page.locator('#export').click()
  await page.getByText('Batch exported · Workspace: My workspace. Markdown, JSON and PNGs are saved; findings marked sent.', { exact: true }).waitFor()
  const beforeEdit = await state()
  const folder = beforeEdit.lastExport!
  const json = await readFile(join(folder, 'findings.json'), 'utf8')
  const markdown = await readFile(join(folder, 'findings.md'), 'utf8')
  const exported: { findings: Finding[] } = JSON.parse(json)
  assert.deepEqual(exported.findings.map(finding => finding.id), captures.map(finding => finding.id))
  assert(exported.findings[0].kind === 'element')
  const exportedPng = join(folder, exported.findings[0].screenshot)
  const png = await readFile(exportedPng)
  for (const finding of beforeEdit.findings) {
    assert(markdown.includes(finding.note))
    assert(finding.exportedAt)
    const time = await page.evaluate(timestamp => new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), finding.exportedAt)
    assert.equal(await card(finding).locator('.finding-status').textContent(), `Sent ${time}`)
  }
  console.log('PASS finding cards show Not sent yet and Sent with the local time after export')
  for (const output of [JSON.stringify(beforeEdit), await readFile(join(data, 'state.json'), 'utf8'), json, markdown, ...copies]) {
    assert(!output.includes('synthetic-secret') && !output.includes('synthetic-textarea-secret'), 'Form values must not appear in finding metadata')
  }
  console.log('PASS input and textarea values stay out of findings, JSON, Markdown and card copies')

  await page.locator('#app-more').click()
  await page.locator('#sensitive').click()
  await page.locator('#sensitive-paths').fill([...beforeEdit.sensitivePaths, '/proof/ordinary'].join('\n'))
  await page.getByRole('button', { name: 'Save paths', exact: true }).click()
  await page.locator('#sensitive-dialog').waitFor({ state: 'hidden' })
  await annotate('#fixture-form', 'Capture after editing sensitive paths')
  const afterEdit = (await state()).findings
  const skipped = afterEdit.at(-1)!
  assert(skipped.kind === 'element' && skipped.screenshot === 'skipped: sensitive path' && !Object.hasOwn(skipped, 'text'))
  assert.deepEqual(afterEdit.slice(0, -1), beforeEdit.findings)
  assert.equal(await readFile(join(folder, 'findings.json'), 'utf8'), json)
  assert.equal(await readFile(join(folder, 'findings.md'), 'utf8'), markdown)
  assert((await readFile(exportedPng)).equals(png))
  console.log('PASS sensitive-path edits change future captures without rewriting findings or exports')
  assert(await card(skipped).getByText('Screenshot skipped: sensitive path.', { exact: true }).isVisible())
  assert.equal(await card(skipped).locator('img').count(), 0)
  console.log('PASS a skipped capture card explains the sensitive path without a thumbnail')

  await navigate('/proof/frames')
  await annotate('#fixture-frame', 'Outer iframe')
  // The inner button fills the shadow host so the pointer crosses the closed shadow boundary.
  await annotate('#fixture-shadow', 'Outer closed-shadow host')
  const outer = (await state()).findings.slice(-2)
  assert.deepEqual(outer.map(finding => finding.kind === 'element' && [finding.selector, finding.tag, finding.text]), [
    ['#fixture-frame', 'iframe', ''], ['#fixture-shadow', 'div', '']
  ])
  console.log('PASS picking uses the outer iframe and closed shadow host without collecting inner text')
  assert(outer[0].kind === 'element')
  const imagePath = join(data, 'captures', outer[0].screenshot)
  assert((await readFile(imagePath)).length > 100)
  await card(outer[0]).getByRole('button', { name: 'Delete', exact: true }).click()
  await card(outer[0]).waitFor({ state: 'hidden' })
  assert(!(await state()).findings.some(finding => finding.id === outer[0].id))
  await assert.rejects(readFile(imagePath), { code: 'ENOENT' })
  console.log('PASS deleting an active unsent card removes its finding and retained PNG')

  await menu('Note on this pane')
  assert.equal(await page.locator('#general-pane').inputValue(), id)
  const note = 'Pane-associated fixture note'
  await page.locator('#general-text').fill(note)
  await page.getByRole('button', { name: 'Save general note', exact: true }).click()
  await page.locator('#general-dialog').waitFor({ state: 'hidden' })
  const associated = (await state()).findings.at(-1)!
  assert.deepEqual([associated.kind, associated.note, associated.paneId, associated.role], ['general', note, id, 'Renamed fixture'])
  console.log('PASS general notes can be associated with a pane and its current role')

  for (const finding of captures.slice(0, 2)) {
    await card(finding).getByRole('button', { name: 'Archive', exact: true }).click()
    await card(finding).waitFor({ state: 'hidden' })
  }
  await page.locator('#filter-archive').selectOption('archived')
  for (const [index, finding] of captures.slice(0, 2).entries()) {
    assert(finding.kind === 'element')
    const path = join(data, 'captures', finding.screenshot)
    await rm(path)
    if (index === 1) await mkdir(path) // unlinking a directory must report a cleanup error
    page.once('dialog', dialog => dialog.accept())
    await card(finding).getByRole('button', { name: 'Delete permanently', exact: true }).click()
    await card(finding).waitFor({ state: 'hidden' })
    assert(!(await state()).findings.some(item => item.id === finding.id))
    await page.locator('#status').filter({
      hasText: index === 0 ? 'Finding permanently deleted' : 'Finding deleted, but capture PNG cleanup failed'
    }).waitFor()
  }
  console.log('PASS permanent delete tolerates missing PNGs and reports cleanup errors without restoring findings')

  await page.locator('#filter-archive').selectOption('all')
  await page.locator('#filter-status').selectOption('unsent')
  await page.locator('#filter-kind').selectOption('general')
  await page.locator('#filter-pane').selectOption(id)
  await page.locator('#filter-search').fill('Pane-associated fixture')
  assert.equal(await page.locator('.finding').count(), 1)
  await card(associated).getByRole('checkbox').check()
  assert.equal(await page.locator('#selection-count').textContent(), '1 selected')
}

export async function assertReviewRelaunch(page: Page, origin: string): Promise<void> {
  await page.waitForFunction(url => (document.querySelector('webview') as Electron.WebviewTag).getURL() === url, `${origin}/proof/saved`)
  console.log('PASS edited start URL loads immediately and is restored instead of ordinary navigation')
  for (const [name, value] of Object.entries({ archive: 'active', status: 'all', kind: 'all', pane: '', search: '' })) {
    assert.equal(await page.locator(`#filter-${name}`).inputValue(), value, `Default ${name} filter`)
  }
  assert.equal(await page.locator('#selection-count').textContent(), '0 selected')
  assert.equal(await page.locator('.finding input:checked').count(), 0)
  assert(await page.getByText('Pane-associated fixture note', { exact: true }).isVisible())
  console.log('PASS findings filters and selection reset on relaunch while findings persist')
}
