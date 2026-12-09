import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import type { AppState } from '../src/shared/model'

export type RelocateVariant = 'initial' | 'lower' | 'renamed' | 'changed-text' | 'missing' | 'duplicates'

export function relocateFixture(variant: RelocateVariant): string {
  const button = (id: string) => `<button id="${id}" aria-label="Stock details" name="stock" style="padding:16px">${
    variant === 'changed-text' ? 'Download invoice' : 'Review stock details'}</button>`
  const gap = '<div style="height:1300px" aria-hidden="true"></div>'
  const target = variant === 'missing' ? '' : button(variant === 'renamed' || variant === 'duplicates' ? 'stock-next' : 'stock')
  return `<section data-relocate-mode="${variant}">${variant === 'initial' ? '' : gap}${target}${
    variant === 'duplicates' ? gap + button('stock-copy') : ''}</section>`
}

interface Fixture {
  page: Page
  base: string
  data: string
  setVariant: (variant: RelocateVariant) => void
  addPaneAt: (label: string, url: string) => Promise<void>
  captureShell: (path: string) => Promise<void>
  guestIds: () => Promise<number[]>
  guestValue: (id: number, script: string) => Promise<unknown>
  annotate: (index: number, selector: string, note: string) => Promise<void>
  paneMenu: (index: number, action: string) => Promise<void>
  nativeEscape: (id: number) => Promise<void>
  clickElement: (index: number, selector: string) => Promise<void>
  stateNow: () => Promise<AppState>
}

export async function proveLocate(f: Fixture): Promise<void> {
  const { page } = f
  const url = `${f.base}/relocate?tab=stock`
  await f.addPaneAt('Reviewer', url)
  await f.addPaneAt('Observer', f.base)
  const pane = page.locator('.pane').first()
  const address = pane.getByRole('textbox', { name: 'Page URL' })
  const ready = () => pane.locator('.pick:enabled').waitFor()
  await ready()
  const ids = await f.guestIds()
  const [id, observer] = ids
  await f.annotate(0, '#stock', 'Find the stock details again')
  const card = page.locator('.finding').filter({ hasText: 'Find the stock details again' })
  const locate = card.getByRole('button', { name: 'Locate', exact: true })
  const status = card.locator('.locate-message')
  const waitStatus = (text: string) => page.waitForFunction(text =>
    Array.from(document.querySelectorAll('.locate-message')).some(node => node.textContent === `Reviewer: ${text}`), text)
  const screenshot = async (name: string) => {
    await f.guestValue(id, `(() => {
      const { promise, resolve } = Promise.withResolvers()
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      return promise
    })()`)
    await f.captureShell(join('/tmp/lookover-relocate', `${name}.png`))
  }
  const outline = `Array.from(document.documentElement.children).find(node => getComputedStyle(node).borderTopColor === 'rgb(237, 75, 22)')`
  const captures = () => readdir(join(f.data, 'captures'))
  const stateFile = () => readFile(join(f.data, 'state.json'), 'utf8')
  const waitForGuest = (expression: string) => page.waitForFunction(expression =>
    (document.querySelector('webview') as Electron.WebviewTag).executeJavaScript(expression).catch(() => false), expression)
  const reload = async (variant: RelocateVariant) => {
    f.setVariant(variant)
    await pane.getByRole('button', { name: 'Reload', exact: true }).click()
    await waitForGuest(`document.querySelector('section')?.dataset.relocateMode === '${variant}'`)
    await ready()
    // Chromium may restore the old scroll position during a real reload.
    await f.guestValue(id, 'scrollTo(0, 0)')
  }
  const expectOutline = async (target: string) => {
    assert.equal(await f.guestValue(id, `(() => {
      const element = document.querySelector('${target}').getBoundingClientRect()
      const mark = (${outline})?.getBoundingClientRect()
      return scrollY > 0 && !!mark && Math.abs(mark.y - element.y) < 1 &&
        Math.abs(mark.width - element.width) < 1 && Math.abs(element.y + element.height / 2 - innerHeight / 2) < 2
    })()`), true, 'Locate must centre and outline the element it found')
  }
  const noMatch = async (message = 'Not found on this page.') => {
    const scroll = await f.guestValue(id, 'scrollY')
    await locate.click()
    await waitStatus(message)
    assert.equal(await f.guestValue(id, 'scrollY'), scroll)
    assert.equal(await f.guestValue(id, `!!(${outline})`), false)
  }

  await screenshot('card-with-locate')
  await reload('lower')
  await f.guestValue(id, 'location.hash = "other"')
  await waitForGuest('location.hash === "#other"')
  await page.getByRole('button', { name: 'Focus Observer', exact: true }).click()
  await page.waitForFunction(async () => {
    const { state } = await window.review.load()
    return state.tiling.current === state.panes[1].id
  })
  const before = await f.stateNow()
  const beforeFile = await stateFile()
  const beforeCaptures = await captures()
  await locate.click()
  await waitStatus('Located exactly.')
  await expectOutline('#stock')
  assert.equal(await f.guestValue(id, 'location.hash'), '#other')
  assert.equal(await f.guestValue(observer, `!!(${outline})`), false)
  assert.deepEqual(await f.stateNow(), before)
  assert.equal(await stateFile(), beforeFile)
  assert.deepEqual(await captures(), beforeCaptures)
  await screenshot('exact-outline')
  await f.nativeEscape(id)
  await waitForGuest(`!(${outline})`)
  await locate.click()
  await waitStatus('Located exactly.')
  await expectOutline('#stock')
  await f.clickElement(0, '#stock')
  await waitForGuest(`!(${outline})`)
  await locate.click()
  await waitStatus('Located exactly.')
  await expectOutline('#stock')
  await f.guestValue(id, 'location.hash = "again"')
  await waitForGuest(`!(${outline}) && location.hash === '#again'`)
  console.log('PASS Locate centres and outlines an exact match after reload without changing state, captures or findings')

  await reload('renamed')
  await locate.click()
  await waitStatus('Likely match.')
  await expectOutline('#stock-next')
  await screenshot('likely-status')
  await reload('changed-text')
  await locate.click()
  await waitStatus('Likely match (text changed).')
  await expectOutline('#stock')
  console.log('PASS Locate reports a likely match for a renamed element or changed text')

  await reload('missing')
  await noMatch()
  await screenshot('not-found-status')
  await reload('duplicates')
  await noMatch()
  console.log('PASS Locate neither scrolls nor outlines for missing or ambiguous elements')

  f.setVariant('lower')
  await address.fill(`${f.base}/relocate?tab=other`)
  await address.press('Enter')
  await waitForGuest(`location.search === '?tab=other' && document.querySelector('section')?.dataset.relocateMode === 'lower'`)
  await ready()
  await locate.click()
  await waitStatus('This pane is on a different page.')
  await screenshot('url-prompt')
  assert.equal(await f.guestValue(id, 'location.search'), '?tab=other')
  assert.equal(await f.guestValue(id, `!!(${outline})`), false)
  await card.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await status.textContent(), '')
  assert.equal(await f.guestValue(id, 'location.search'), '?tab=other')
  await locate.click()
  await card.getByRole('button', { name: 'Open finding URL in this pane' }).click()
  await waitStatus('Located exactly.')
  assert.equal(await f.guestValue(id, 'location.href'), url)
  await expectOutline('#stock')
  console.log('PASS Locate asks before navigating and locates automatically after opening the finding URL')

  await f.paneMenu(0, 'Park')
  await page.waitForFunction(() => document.querySelector('.pane')?.classList.contains('minimized'))
  const parked = await f.stateNow()
  await locate.click()
  await waitStatus('Located exactly.')
  assert.equal(await pane.evaluate(node => node.classList.contains('minimized')), false)
  assert.deepEqual(await f.guestIds(), ids)
  const restored = await f.stateNow()
  assert.equal(restored.revision, parked.revision + 1)
  assert.equal(restored.tiling.current, parked.panes[0].id)
  assert.deepEqual({ ...restored, tiling: parked.tiling, workspaces: restored.workspaces.map(workspace =>
    workspace.id === parked.activeWorkspaceId ? { ...workspace, tiling: parked.tiling } : workspace), revision: parked.revision }, parked)
  assert.deepEqual(await captures(), beforeCaptures)
  console.log('PASS Locate restores the same parked guest with only a tiling change')

  // The original finding still has text. Adding its live path to the list
  // must suppress both the exact-selector downgrade and fallback text points.
  assert.equal(restored.findings[0].kind === 'element' && restored.findings[0].text, 'Review stock details')
  await page.locator('#app-more').click()
  await page.locator('#sensitive').click()
  const paths = page.locator('#sensitive-paths')
  await paths.fill(`${await paths.inputValue()}\n/relocate`)
  await page.getByRole('button', { name: 'Save paths', exact: true }).click()
  await page.locator('#sensitive-dialog').waitFor({ state: 'hidden' })
  await reload('changed-text')
  await locate.click()
  await waitStatus('Located exactly. Text matching skipped on this sensitive path.')
  await expectOutline('#stock')
  await reload('renamed')
  await noMatch('Not found on this page. Text matching skipped on this sensitive path.')
  console.log('PASS Locate reports sensitive paths and skips text for both selector and fallback matching')

  await page.locator('#general-note').click()
  await page.locator('#general-text').fill('A note without a page')
  await page.getByRole('button', { name: 'Save general note' }).click()
  const general = page.locator('.finding').filter({ hasText: 'A note without a page' })
  await general.waitFor()
  assert.equal(await general.getByRole('button', { name: 'Locate', exact: true }).count(), 0)

  await page.locator('#workspace-switcher-button').click()
  await page.getByRole('button', { name: 'Open Library', exact: true }).click()
  const library = page.locator('#workspace-library')
  await library.getByRole('button', { name: 'New workspace', exact: true }).click()
  await page.getByRole('textbox', { name: 'Workspace name', exact: true }).fill('Other reviews')
  await page.getByRole('button', { name: 'Create workspace', exact: true }).click()
  await page.locator('#workspace-name').filter({ hasText: 'Other reviews' }).waitFor()
  await library.waitFor({ state: 'hidden' })
  await page.locator('#filter-scope').selectOption({ label: 'All workspaces' })
  assert.equal(await locate.isDisabled(), true)
  assert.match((await locate.getAttribute('aria-description'))!, /Open this finding’s workspace/)

  await page.locator('#workspace-switcher-button').click()
  await page.getByRole('option', { name: /^My workspace/ }).click()
  await page.locator('#workspace-name').filter({ hasText: 'My workspace' }).waitFor()
  assert.equal(await locate.isEnabled(), true)
  page.once('dialog', dialog => dialog.accept())
  await f.paneMenu(0, 'Remove')
  await page.waitForFunction(() => document.querySelectorAll('.pane').length === 1)
  assert.equal(await locate.isDisabled(), true)
  assert.match((await locate.getAttribute('aria-description'))!, /pane was removed/)
  console.log('PASS Locate is unavailable for other workspaces, removed panes and general notes')
}
