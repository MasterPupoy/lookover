import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ElectronApplication, Locator, Page } from 'playwright'
import type { AppState, Finding } from '../src/shared/model'
import { findTagText, tagNames } from '../src/shared/tags'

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

const shots = '/tmp/lookover-tags'

// Assertions on main's state after a UI action, retried until the IPC round trip lands.
async function eventually(check: () => Promise<void>, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    try { return await check() } catch (error) {
      if (Date.now() > deadline) throw error
      await delay(50)
    }
  }
}

export async function proveTags(fixture: Fixture): Promise<void> {
  const { page, app, base } = fixture
  await mkdir(shots, { recursive: true })
  const state = (): Promise<AppState> => page().evaluate(() => window.review.load().then(({ state }) => state))
  const loc = (selector: string) => page().locator(selector)
  const button = (name: string, scope: Page | Locator = page()) => scope.getByRole('button', { name, exact: true })
  const shot = (name: string) => page().screenshot({ path: join(shots, `${name}.png`), mask: [loc('#export-path')], maskColor: '#141d29' })
  const card = (id: string) => loc(`#queue .finding[data-finding-id="${id}"]`)
  const cardChips = (id: string) => card(id).locator('.tag-chips .tag-chip').allTextContents()
  const shownCards = () => loc('#queue .finding').evaluateAll(cards => cards.map(item => (item as HTMLElement).dataset.findingId))
  const findingTags = async (id: string) => {
    const current = await state()
    return tagNames(current.tagRegistry, current.findings.find(item => item.id === id)?.tags)
  }
  const tagId = async (text: string) => findTagText((await state()).tagRegistry, text)!.id
  const picker = loc('#tag-picker')
  const search = picker.getByRole('searchbox', { name: 'Find or create a tag', exact: true })
  const option = (scope: Locator, name: string) => scope.getByRole('checkbox', { name, exact: true })
  const openCardPicker = async (id: string) => {
    await card(id).getByRole('button', { name: /^Tags for / }).click()
    await picker.waitFor()
  }
  const create = async (text: string) => {
    await search.fill(text)
    await button(`Create “${text}”`, picker).click()
    await option(picker, text).and(page().locator(':checked')).waitFor()
  }
  const closePicker = async () => {
    await button('Done', picker).click()
    await picker.waitFor({ state: 'detached' })
  }
  const general = async (text: string) => {
    await loc('#general-note').click()
    await loc('#general-text').fill(text)
    await button('Save general note').click()
    await loc('#general-dialog').waitFor({ state: 'hidden' })
  }

  await fixture.addPaneAt('Admin fixture', `${base}/login?as=admin`)
  await fixture.waitRole((await fixture.guestIds())[0], 'admin')
  await fixture.annotate(0, '#action', 'Primary action label is vague')
  await general('Empty state copy is unclear')
  await general('Footer links overlap on small screens')
  await eventually(async () => assert.equal((await state()).findings.length, 3))
  const [element, empty, footer] = (await state()).findings.map(item => item.id)
  assert.deepEqual((await state()).tagRegistry, { namespaces: [], tags: [] })

  // Create on the fly from a card: the namespace and tag are made and applied in one step.
  await openCardPicker(element)
  await create('severity:high')
  await search.fill('severity:low')
  await search.press('Enter')
  await option(picker, 'severity:low').and(page().locator(':checked')).waitFor()
  await search.fill('Severity:HIGH')
  assert.equal(await button('Create “Severity:HIGH”', picker).count(), 0, 'An existing tag in another case is offered, not created again')
  await search.fill('severity:')
  assert.equal(await picker.locator('.tag-create').isDisabled(), true)
  await search.fill('')
  await closePicker()
  assert.deepEqual(await findingTags(element), ['severity:high', 'severity:low'])
  assert.deepEqual((await state()).tagRegistry.namespaces.map(({ name, exclusive }) => ({ name, exclusive })), [{ name: 'severity', exclusive: false }])
  assert.deepEqual(await cardChips(element), ['severity:high', 'severity:low'])
  console.log('PASS card picker creates namespace:value tags on the fly and applies them')

  // Exclusivity: refused while an item holds two values, then enforced on apply.
  await loc('#manage-tags').click()
  const manager = loc('#tag-manager')
  await manager.waitFor()
  await button('Edit namespace severity', manager).click()
  const namespaceEditor = loc('#tag-namespace-edit')
  await namespaceEditor.getByRole('checkbox', { name: /^Exclusive/ }).check()
  await button('Save', namespaceEditor).click()
  await namespaceEditor.getByRole('alert').filter({ hasText: "severity can't be exclusive: 1 item has more than one severity tag. Remove the extra tags first." }).waitFor()
  assert.equal((await state()).tagRegistry.namespaces[0].exclusive, false)
  await button('Cancel', namespaceEditor).click()
  await button('Done', manager).click()
  await openCardPicker(element)
  await option(picker, 'severity:low').uncheck()
  await closePicker()
  await eventually(async () => assert.deepEqual(await findingTags(element), ['severity:high']))
  await loc('#manage-tags').click()
  await button('Edit namespace severity', manager).click()
  await namespaceEditor.getByRole('checkbox', { name: /^Exclusive/ }).check()
  await namespaceEditor.getByRole('combobox', { name: 'Colour', exact: true }).selectOption({ label: 'Orange' })
  await button('Save', namespaceEditor).click()
  await namespaceEditor.waitFor({ state: 'detached' })
  await manager.getByText('Exclusive', { exact: true }).waitFor()
  assert.equal((await state()).tagRegistry.namespaces[0].exclusive, true)
  await button('Done', manager).click()
  await openCardPicker(element)
  await picker.getByText('· one value').waitFor()
  await option(picker, 'severity:low').check()
  await option(picker, 'severity:high').and(page().locator(':not(:checked)')).waitFor()
  await create('flaky')
  await shot('01-picker')
  await closePicker()
  assert.deepEqual(await findingTags(element), ['severity:low', 'flaky'])
  await openCardPicker(empty)
  await option(picker, 'severity:high').check()
  await option(picker, 'flaky').check()
  await closePicker()
  await eventually(async () => assert.deepEqual(await findingTags(empty), ['severity:high', 'flaky']))
  await shot('02-card-chips')
  console.log('PASS exclusive namespace is refused while items conflict; severity:low replaces severity:high in the picker')

  // Panes and workspaces are tagged by mouse from the pane menu and the Library row menu.
  const pane = loc('.pane').first()
  await pane.locator('.pane-menu-toggle').click()
  await button('Tags…', pane).click()
  await create('env:staging')
  await closePicker()
  await pane.locator('.pane-tags .tag-chip', { hasText: 'env:staging' }).waitFor()
  const paneId = (await state()).panes[0].id
  assert.deepEqual(tagNames((await state()).tagRegistry, (await state()).panes[0].tags), ['env:staging'])
  await pane.locator('.pane-toolbar').screenshot({ path: join(shots, '03-pane-chips.png') })
  const workspaceName = (await state()).workspaces[0].name
  await loc('#workspace-switcher-button').click()
  await button('Open Library').click()
  const library = loc('#workspace-library')
  await library.waitFor()
  const manageWorkspace = async (name: string, action: string) => {
    await button(`Manage ${name}`, library).click()
    await button(action, loc('#workspace-manage')).click()
  }
  await manageWorkspace(workspaceName, 'Tags…')
  await create('release:beta')
  await closePicker()
  await manageWorkspace(workspaceName, 'Duplicate')
  const copyName = `${workspaceName} copy`
  await button('Duplicate', loc('#workspace-duplicate')).click()
  await button(`Manage ${copyName}`, library).waitFor()
  await manageWorkspace(copyName, 'Tags…')
  await create('release:stable')
  await closePicker()
  const workspaceTags = async () => {
    const current = await state()
    return current.workspaces.map(item => [item.name, tagNames(current.tagRegistry, item.tags)])
  }
  assert.deepEqual(await workspaceTags(), [[workspaceName, ['release:beta']], [copyName, ['release:beta', 'release:stable']]])
  const rows = () => library.locator('.lo-ws-tree-row:not(.lo-ws-folder) > .lo-ws-tree-open').evaluateAll(items => items.map(item => item.getAttribute('aria-label')))
  // Rows show the first tag and a +N chip; the row's description names every tag.
  await library.locator('.lo-ws-tree-open .tag-more[title="release:stable"]').waitFor()
  assert.match((await library.getByRole('button', { name: copyName, exact: true }).getAttribute('aria-description'))!, / · Tags: release:beta, release:stable$/)
  await shot('04-library-rows')
  console.log('PASS pane menu and Library row menu tag panes and workspaces; duplicates keep workspace tags')

  // Library filter: every selected condition must match; a namespace condition matches any value.
  await button('Filter by tag', library).click()
  const filter = loc('#tag-filter')
  await option(filter, 'release:stable').check()
  await eventually(async () => assert.deepEqual(await rows(), [copyName]))
  await option(filter, 'release:stable').uncheck()
  await option(filter, 'release: any').check()
  await eventually(async () => assert.deepEqual((await rows()).sort(), [copyName, workspaceName].sort()))
  await option(filter, 'release:beta').check()
  await option(filter, 'env: any').check()
  await eventually(async () => assert.deepEqual(await rows(), []))
  await library.getByText('No matching workspaces, folders or links.').waitFor()
  await button('Clear', filter).click()
  await button('Done', filter).click()
  await eventually(async () => assert.equal((await rows()).length, 2))
  await library.getByRole('button', { name: 'Manage tags', exact: true }).click()
  await manager.getByRole('region', { name: 'Namespace release', exact: true }).waitFor()
  await button('Done', manager).click()
  await manager.waitFor({ state: 'detached' })
  await button('Close Library', library).click()
  console.log('PASS Library tag filter needs every condition and a namespace matches any value')

  // Rail filter (AND) and sort by namespace; both are view state.
  assert.deepEqual(await shownCards(), [footer, empty, element])
  await loc('#filter-tags').click()
  await option(filter, 'flaky').check()
  await eventually(async () => assert.deepEqual(await shownCards(), [empty, element]))
  await option(filter, 'severity:high').check()
  await eventually(async () => assert.deepEqual(await shownCards(), [empty]))
  await button('Done', filter).click()
  await loc('#tag-filter-chips').getByRole('button', { name: 'Remove tag filter severity:high', exact: true }).waitFor()
  await shot('05-filtered-rail')
  await loc('#tag-filter-chips').getByRole('button', { name: 'Remove tag filter severity:high', exact: true }).click()
  await loc('#tag-filter-chips').getByRole('button', { name: 'Remove tag filter flaky', exact: true }).click()
  await loc('#tag-filter-chips').waitFor({ state: 'hidden' })
  await loc('#filter-tags').click()
  await option(filter, 'severity: any').check()
  await eventually(async () => assert.deepEqual(await shownCards(), [empty, element]))
  await button('Clear', filter).click()
  await button('Done', filter).click()
  await loc('#filter-sort').selectOption({ label: 'Sort by severity' })
  assert.deepEqual(await shownCards(), [empty, element, footer])
  await loc('#filter-sort').selectOption({ label: 'Newest first' })
  assert.deepEqual(await shownCards(), [footer, empty, element])
  console.log('PASS rail tag filter is AND with namespace any-value; sort by namespace follows registry order, untagged last')

  // Hand-offs carry tag names, never IDs.
  const ids = (await state()).tagRegistry.tags.map(tag => tag.id)
  const clipboard = () => app().evaluate(({ clipboard }) => clipboard.readText())
  await button('Copy', card(empty)).click()
  await eventually(async () => assert.match(await clipboard(), /Tags: severity:high, flaky/))
  await loc('#copy-agent').click()
  await eventually(async () => assert.match(await clipboard(), /Footer links overlap/))
  const copied = await clipboard()
  assert.match(copied, /Tags: severity:low, flaky/)
  assert.match(copied, /Tags: severity:high, flaky/)
  assert.match(copied, new RegExp(`${workspaceName}\\nTags: release:beta\\n`))
  assert.match(copied, /"tags": \[\s*"env:staging"\s*\]/)
  const exported = await page().evaluate(ids => window.review.exportBatch(ids), [element, empty, footer])
  const folder = exported.lastExport!
  const json = JSON.parse(await readFile(join(folder, 'findings.json'), 'utf8')) as { findings: Finding[]; panes: { tags?: string[] }[] }
  assert.deepEqual(json.findings.map(item => item.tags), [['severity:low', 'flaky'], ['severity:high', 'flaky'], undefined])
  assert.deepEqual(json.panes.map(item => item.tags), [['env:staging']])
  const markdown = await readFile(join(folder, 'findings.md'), 'utf8')
  assert.match(markdown, /Tags: severity:low, flaky/)
  assert.match(markdown, /Tags: release:beta/)
  for (const output of [copied, JSON.stringify(json), markdown]) for (const id of ids) assert(!output.includes(id), 'Hand-offs name tags, not IDs')
  console.log('PASS Copy, Copy for agent and Export include finding, pane and workspace tag names')

  // Agents read tag names; even a Read and manage agent has no way to change tags.
  const config = await page().evaluate(() => window.review.agentConfig())
  const client = new Client({ name: 'Tag reader', version: 'fixture' })
  const transport = new StreamableHTTPClientTransport(new URL(config.endpoint), {
    requestInit: { headers: { authorization: `Bearer ${config.secret}` } },
    fetch: (input, init) => fetch(input, { ...init, proxy: false, redirect: 'error' })
  })
  const ready = client.connect(transport, { timeout: 15_000 })
  void ready.catch(() => {})
  const approval = page().getByRole('dialog', { name: 'An agent wants to connect', exact: true })
  await approval.getByText('Tag reader', { exact: true }).first().waitFor()
  assert.equal(await loc('#agent-approval-permission').inputValue(), 'manage')
  await button('Allow', approval).click()
  await ready
  try {
    const call = async <T>(name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 12_000 })
      assert(!result.isError, `${name} failed`)
      return result.structuredContent as T
    }
    type Read = { tags?: string[]; paneTags?: string[]; note: string }
    const read = await call<{ finding: Read }>('get_finding', { id: element })
    assert.deepEqual(read.finding.tags, ['severity:low', 'flaky'])
    assert.deepEqual(read.finding.paneTags, ['env:staging'])
    const listed = await call<{ findings: Read[] }>('list_findings', { query: 'severity:high' })
    assert.deepEqual(listed.findings.map(item => item.note), ['Empty state copy is unclear'])
    const info = await call<{ workspaces: { name: string; tags?: string[] }[] }>('get_workspace_info')
    assert.deepEqual(info.workspaces.map(({ name, tags }) => ({ name, tags })), [{ name: workspaceName, tags: ['release:beta'] }])
    const { tools } = await client.listTools()
    assert(tools.length > 4 && tools.every(item => !/tag/i.test(item.name)), 'No MCP tool changes tags')
    const before = JSON.stringify((await state()).tagRegistry)
    const attempt = await client.callTool({ name: 'set_tags', arguments: { id: element, tags: ['severity:high'] } }).catch((error: Error) => ({ isError: true, error }))
    assert.equal(attempt.isError, true)
    await assert.rejects(call('resolve_finding', { id: element, reply: 'Done', tags: ['severity:high'] }))
    assert.equal(JSON.stringify((await state()).tagRegistry), before)
    assert.deepEqual(await findingTags(element), ['severity:low', 'flaky'])
  } finally {
    await client.close()
  }
  console.log('PASS agents read finding, pane and workspace tag names; a Read and manage agent has no tag tool and cannot change tags')

  // Manager rename and delete show counts and update every item that uses the tag.
  await loc('#manage-tags').click()
  await manager.waitFor()
  await shot('06-tags-manager')
  await button('Edit tag flaky', manager).click()
  const tagEditor = loc('#tag-edit')
  await tagEditor.getByText('Renaming updates every item that uses it: 2 findings, 0 panes and 0 workspaces.', { exact: true }).waitFor()
  await button('Cancel', tagEditor).click()
  // Renaming into an existing name is refused; tags never merge.
  await button('Edit tag severity:low', manager).click()
  await tagEditor.getByRole('textbox', { name: 'Value in severity', exact: true }).fill('HIGH')
  await button('Save', tagEditor).click()
  await tagEditor.getByRole('alert').filter({ hasText: 'The tag severity:high already exists. Choose another name.' }).waitFor()
  await button('Cancel', tagEditor).click()
  await button('Edit namespace severity', manager).click()
  await namespaceEditor.getByRole('textbox', { name: 'Name', exact: true }).fill('Release')
  await button('Save', namespaceEditor).click()
  await namespaceEditor.getByRole('alert').filter({ hasText: 'The namespace release already exists. Choose another name.' }).waitFor()
  await button('Cancel', namespaceEditor).click()
  const flaky = await tagId('flaky')
  await button('Edit tag flaky', manager).click()
  await tagEditor.getByRole('textbox', { name: 'Name', exact: true }).fill('intermittent')
  await button('Save', tagEditor).click()
  await tagEditor.waitFor({ state: 'detached' })
  await eventually(async () => assert.deepEqual(await cardChips(element), ['severity:low', 'intermittent']))
  assert.equal(await tagId('intermittent'), flaky)
  assert.deepEqual((await state()).findings.map(item => item.tags?.includes(flaky) ?? false), [true, true, false])
  await button('Delete tag env:staging', manager).click()
  const remove = loc('#tag-delete')
  // The duplicated workspace copied the pane, so its pane holds the tag too.
  await remove.getByText("Removes env:staging from 0 findings, 2 panes and 0 workspaces. This can't be undone.", { exact: true }).waitFor()
  await shot('07-delete-confirmation')
  await button('Delete tag', remove).click()
  await remove.waitFor({ state: 'detached' })
  await pane.locator('.pane-tags').waitFor({ state: 'hidden' })
  assert.equal((await state()).panes[0].tags, undefined)
  await button('Delete namespace release', manager).click()
  await remove.getByText("Deletes 2 tags in release (release:beta, release:stable) and removes them from 0 findings, 0 panes and 2 workspaces. This can't be undone.", { exact: true }).waitFor()
  await button('Delete namespace', remove).click()
  await remove.waitFor({ state: 'detached' })
  assert.deepEqual(await workspaceTags(), [[workspaceName, []], [copyName, []]])
  assert.deepEqual((await state()).tagRegistry.namespaces.map(item => item.name), ['severity', 'env'])
  await button('Done', manager).click()
  console.log('PASS Tags manager renames in place and deletes with finding, pane and workspace counts')

  // Main enforces the rules for any shell IPC, not only the picker.
  const [high, low] = [await tagId('severity:high'), await tagId('severity:low')]
  await page().evaluate(([id, high, low]) => Promise.all([high, low].map(tagId =>
    window.review.changeTags({ kind: 'apply', target: { kind: 'finding', id }, tagId }))), [footer, high, low])
  assert.deepEqual(await findingTags(footer), ['severity:low'])
  await assert.rejects(page().evaluate(id => window.review.changeTags({ kind: 'apply', target: { kind: 'finding', id }, tagId: '00000000-0000-4000-8000-000000000000' }), footer), /That tag no longer exists/)
  const current = await state()
  await page().evaluate(({ panes, revision, tags }) => window.review.savePanes(panes.map(item => ({ ...item, tags })), revision),
    { panes: current.panes, revision: current.revision, tags: [high, low] })
  assert.equal((await state()).panes[0].tags, undefined, 'Pane saves cannot write tags')
  assert.equal((await state()).panes[0].id, paneId)
  console.log('PASS exclusive values are enforced in main for direct IPC; pane saves cannot write tags')

  await fixture.relaunch()
  await card(element).locator('.tag-chip', { hasText: 'intermittent' }).waitFor()
  assert.deepEqual(await cardChips(element), ['severity:low', 'intermittent'])
  assert.deepEqual(await cardChips(footer), ['severity:low'])
  assert.equal((await state()).tagRegistry.namespaces[0].exclusive, true)
  assert.equal((await state()).tagRegistry.namespaces[0].colour, '#ffb37a')
  assert.equal(await card(element).locator('.tag-chip', { hasText: 'severity:low' }).evaluate(chip => getComputedStyle(chip).borderTopColor), 'rgb(255, 179, 122)')
  assert.equal(await loc('#filter-sort').inputValue(), '')
  assert.equal(await loc('#tag-filter-chips').isHidden(), true)
  console.log('PASS tags, colours and exclusivity survive relaunch; tag filter and sort reset')
}
