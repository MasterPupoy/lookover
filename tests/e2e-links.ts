import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ElectronApplication, Locator, Page } from 'playwright'
import type { AppState, ExportFinding, HandoffLink } from '../src/shared/model'

interface Fixture {
  page(): Page
  app(): ElectronApplication
  base: string
  addPaneAt(label: string, url: string): Promise<void>
  guestIds(): Promise<number[]>
  waitRole(id: number, role: string): Promise<void>
  annotate(index: number, selector: string, note: string): Promise<void>
  relaunch(): Promise<void>
}
// Set in Electron's main process by `stubBrowser`.
declare global { var lookoverOpened: string[] | undefined }

const shots = '/tmp/lookover-note-links'
// Made-up tracker URLs; the system browser is stubbed, so nothing opens them.
const pr = 'https://github.com/example-org/example-app/pull/12'
const issue = 'https://linear.app/example/issue/ABC-123/fix-checkout-total'
const scratch = 'https://docs.example.test/scratch'
const agentLink = 'https://github.com/example-org/example-app/pull/34'

async function eventually(check: () => Promise<void>, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    try { return await check() } catch (error) {
      if (Date.now() > deadline) throw error
      await delay(50)
    }
  }
}

export async function proveLinks(fixture: Fixture): Promise<void> {
  const { page, app, base } = fixture
  await mkdir(shots, { recursive: true })
  const linked = `${base}/linked?from=finding`
  const state = (): Promise<AppState> => page().evaluate(() => window.review.load().then(({ state }) => state))
  const loc = (selector: string) => page().locator(selector)
  const button = (name: string, scope: Page | Locator = page()) => scope.getByRole('button', { name, exact: true })
  const shot = (name: string) => page().screenshot({ path: join(shots, `${name}.png`), mask: [loc('#export-path')], maskColor: '#141d29' })
  const card = (id: string) => loc(`#queue .finding[data-finding-id="${id}"]`)
  const chips = (id: string) => card(id).locator('.finding-links .link-open').allTextContents()
  const stored = async (id: string) => (await state()).findings.find(item => item.id === id)?.links?.map(({ url, label }) => ({ url, ...(label ? { label } : {}) }))
  const clipboard = () => app().evaluate(({ clipboard }) => clipboard.readText())
  const opened = () => app().evaluate(() => globalThis.lookoverOpened)
  // Never open a real browser: record what main hands to the OS instead.
  const stubBrowser = () => app().evaluate(({ shell }) => {
    const urls: string[] = []
    globalThis.lookoverOpened = urls
    shell.openExternal = async (url: string) => { urls.push(url) }
  })
  const dialog = loc('#link-dialog')
  const addLink = async (id: string, url: string, label = '') => {
    await card(id).getByRole('button', { name: /^Add link to / }).click()
    await dialog.waitFor()
    await loc('#link-url').fill(url)
    await loc('#link-label').fill(label)
    await button('Add link', dialog).click()
  }

  await stubBrowser()
  await fixture.addPaneAt('Admin fixture', `${base}/login?as=admin`)
  await fixture.waitRole((await fixture.guestIds())[0], 'admin')
  await fixture.annotate(0, '#action', 'Checkout total is wrong')
  await loc('#general-note').click()
  await loc('#general-text').fill('Release notes need the tracking issue')
  await button('Save general note').click()
  await loc('#general-dialog').waitFor({ state: 'hidden' })
  await eventually(async () => assert.equal((await state()).findings.length, 2))
  const [element, general] = (await state()).findings.map(item => item.id)
  assert.equal((await state()).findings.every(item => item.links === undefined), true)

  // Add by mouse; recognised URLs show short labels, other URLs show the reviewer's label.
  await addLink(element, pr)
  await dialog.waitFor({ state: 'hidden' })
  await addLink(element, issue)
  await dialog.waitFor({ state: 'hidden' })
  await addLink(element, linked, 'Linked page')
  await dialog.waitFor({ state: 'hidden' })
  await addLink(element, scratch, 'Scratch')
  await dialog.waitFor({ state: 'hidden' })
  await eventually(async () => assert.deepEqual(await chips(element), ['example-org/example-app#12', 'ABC-123', 'Linked page', 'Scratch']))
  assert.equal(await button('example-org/example-app#12', card(element)).getAttribute('title'), pr)
  assert.equal(await button('ABC-123', card(element)).getAttribute('title'), issue)
  // A URL with embedded credentials is refused with a message, and nothing is saved.
  await addLink(general, 'https://reviewer:secret@app.example.test/', 'Signed-in page')
  await dialog.getByRole('alert').filter({ hasText: 'Remove the username or password from the link. Lookover does not keep credentials in URLs.' }).waitFor()
  await shot('02-credentials-refused')
  await button('Cancel', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await stored(general), undefined)
  await assert.rejects(page().evaluate(id => window.review.changeLinks({ kind: 'add', findingId: id, url: 'javascript:alert(1)' }), general),
    /Links must start with https:\/\/ or http:\/\//)
  console.log('PASS reviewer adds GitHub and Linear links by mouse and sees short labels; a link with credentials is refused')

  await button('Remove link Scratch', card(element)).click()
  await eventually(async () => assert.deepEqual(await chips(element), ['example-org/example-app#12', 'ABC-123', 'Linked page']))
  assert.deepEqual(await stored(element), [{ url: pr }, { url: issue }, { url: linked, label: 'Linked page' }])
  assert.equal((await state()).findings.find(item => item.id === element)!.history, undefined, 'Link edits add no finding history')
  console.log('PASS removing a link chip updates the card and stored finding without history')

  // Click opens through main; the context menu copies.
  await button('example-org/example-app#12', card(element)).click()
  await eventually(async () => assert.deepEqual(await opened(), [pr]))
  const menu = loc('#link-menu')
  await button('ABC-123', card(element)).click({ button: 'right' })
  await menu.waitFor()
  assert.deepEqual(await menu.getByRole('button').allTextContents(), ['Open in system browser', 'Open in new pane', 'Copy link'])
  await shot('03-link-menu')
  await button('Copy link', menu).click()
  await eventually(async () => assert.equal(await clipboard(), issue))
  await menu.waitFor({ state: 'hidden' })
  await button('ABC-123', card(element)).click({ button: 'right' })
  await button('Open in system browser', menu).click()
  await eventually(async () => assert.deepEqual(await opened(), [pr, issue]))
  console.log('PASS clicking a link chip opens the system browser through main; Copy link copies the URL')

  // Open in new pane uses the finding pane's session: the fixture cookie shows the same sign-in.
  const source = (await state()).panes[0]
  await button('Linked page', card(element)).click({ button: 'right' })
  await button('Open in new pane', menu).click()
  await eventually(async () => assert.equal((await state()).panes.length, 2))
  const added = (await state()).panes[1]
  assert.deepEqual([added.session, added.startUrl, added.label], [source.session, linked, 'Linked page'])
  await page().waitForFunction(() => document.querySelectorAll('webview').length === 2)
  await fixture.waitRole((await fixture.guestIds())[1], 'admin')
  const afterOpen = await state()
  assert.equal(afterOpen.workspaces.find(item => item.id === afterOpen.activeWorkspaceId)!.sessions.length, 1)
  // A general note without a pane has no session to use: the item is disabled and says why.
  await addLink(general, 'https://docs.example.test/release-notes')
  await dialog.waitFor({ state: 'hidden' })
  await button('docs.example.test/release-notes', card(general)).click({ button: 'right' })
  assert.equal(await button('Open in new pane', menu).isDisabled(), true)
  await menu.getByText('This note has no pane, so there is no session to use.', { exact: true }).waitFor()
  await shot('04-open-in-pane-unavailable')
  await page().keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  console.log('PASS Open in new pane uses the finding pane’s session; unavailable without a pane, with the reason shown')

  // Hand-offs carry each link's label or short label and its URL, never link IDs.
  const linkIds = (await state()).findings.flatMap(item => item.links ?? []).map(link => link.id)
  await button('Copy', card(element)).click()
  await eventually(async () => assert.match(await clipboard(), /Checkout total is wrong/))
  const cardCopy = await clipboard()
  const lines = `Links:\n- example-org/example-app#12: ${pr}\n- ABC-123: ${issue}\n- Linked page: ${linked}\n`
  assert(cardCopy.includes(lines), 'Card Copy lists the links')
  await loc('#copy-agent').click()
  await eventually(async () => assert.match(await clipboard(), /Release notes need the tracking issue/))
  const forAgent = await clipboard()
  assert(forAgent.includes(lines) && forAgent.includes('Links:\n- https://docs.example.test/release-notes\n'), 'Copy for agent lists the links')
  const exported = await page().evaluate(ids => window.review.exportBatch(ids), [element, general])
  const folder = exported.lastExport!
  const json = JSON.parse(await readFile(join(folder, 'findings.json'), 'utf8')) as { findings: ExportFinding[] }
  const elementLinks: HandoffLink[] = [
    { url: pr, shortLabel: 'example-org/example-app#12' }, { url: issue, shortLabel: 'ABC-123' }, { url: linked, label: 'Linked page' }
  ]
  assert.deepEqual(json.findings.map(item => item.links), [elementLinks, [{ url: 'https://docs.example.test/release-notes' }]])
  const markdown = await readFile(join(folder, 'findings.md'), 'utf8')
  assert(markdown.includes(lines), 'Markdown export lists the links')
  for (const output of [cardCopy, forAgent, JSON.stringify(json), markdown]) for (const id of linkIds) assert(!output.includes(id), 'Hand-offs carry no link IDs')
  console.log('PASS Copy, Copy for agent and Export include link labels, short labels and URLs')

  // Agents read reviewer links but have no way to change them; their own resolve link shows beside them.
  const config = await page().evaluate(() => window.review.agentConfig())
  const client = new Client({ name: 'Link reader', version: 'fixture' })
  const transport = new StreamableHTTPClientTransport(new URL(config.endpoint), {
    requestInit: { headers: { authorization: `Bearer ${config.secret}` } },
    fetch: (input, init) => fetch(input, { ...init, proxy: false, redirect: 'error' })
  })
  const ready = client.connect(transport, { timeout: 15_000 })
  void ready.catch(() => {})
  const approval = page().getByRole('dialog', { name: 'An agent wants to connect', exact: true })
  await approval.getByText('Link reader', { exact: true }).first().waitFor()
  await button('Allow', approval).click()
  await ready
  try {
    const call = async <T>(name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 12_000 })
      assert(!result.isError, `${name} failed`)
      return result.structuredContent as T
    }
    const read = await call<{ finding: { links?: HandoffLink[] } }>('get_finding', { id: element })
    assert.deepEqual(read.finding.links, elementLinks)
    const listed = await call<{ findings: { note: string; links?: HandoffLink[] }[] }>('list_findings')
    assert.deepEqual(listed.findings.find(item => item.note === 'Checkout total is wrong')?.links, elementLinks)
    const { tools } = await client.listTools()
    assert(tools.length > 4 && tools.every(item => !/link/i.test(item.name)), 'No MCP tool changes reviewer links')
    await call('take_finding', { id: element })
    await assert.rejects(call('resolve_finding', { id: element, reply: 'Fixed', links: [{ url: scratch }] }))
    await call('resolve_finding', { id: element, reply: 'Fixed the rounding.', link: agentLink })
    assert.deepEqual(await stored(element), [{ url: pr }, { url: issue }, { url: linked, label: 'Linked page' }])
  } finally {
    await client.close()
  }
  const agentChip = button('Agent: example-org/example-app#34', card(element))
  await agentChip.waitFor()
  assert.equal(await agentChip.getAttribute('title'), agentLink)
  assert.equal(await agentChip.evaluate(chip => chip.parentElement!.classList.contains('finding-links')), true)
  assert.equal(await agentChip.evaluate(chip => getComputedStyle(chip).borderTopStyle), 'dashed')
  await card(element).scrollIntoViewIfNeeded()
  await shot('01-link-chips-with-agent-link')
  page().once('dialog', prompt => {
    assert.match(prompt.message(), /agent-reported link/)
    void prompt.accept()
  })
  await agentChip.click()
  await eventually(async () => assert.deepEqual(await opened(), [pr, issue, agentLink]))
  console.log('PASS agents read reviewer links but cannot change them; the agent resolve link shows beside them as Agent: …')

  await fixture.relaunch()
  await card(element).locator('.finding-links').waitFor()
  assert.deepEqual(await chips(element), ['example-org/example-app#12', 'ABC-123', 'Linked page'])
  assert.deepEqual(await chips(general), ['docs.example.test/release-notes'])
  await button('Agent: example-org/example-app#34', card(element)).waitFor()
  assert.deepEqual(await stored(element), [{ url: pr }, { url: issue }, { url: linked, label: 'Linked page' }])
  console.log('PASS links survive relaunch')
}
