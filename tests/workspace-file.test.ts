import { randomUUID } from 'node:crypto'
import { expect, test } from 'bun:test'
import { unzipSync, zipSync } from 'fflate'
import { MAX_FILE_BYTES, encodeWorkspaceFile, parseWorkspaceFile, prepareWorkspaceFile, prepareWorkspaceImport, previewWorkspaceFile } from '../src/main/workspace-file'
import { blankWorkspace, storedState } from '../src/shared/library'
import { initialState } from '../src/shared/logic'
import { roleColours, type AppState, type ElementFinding, type TagRegistry, type Workspace } from '../src/shared/model'
import { tagNames } from '../src/shared/tags'
import { stateSchema } from '../src/shared/schema'

const now = '2026-12-09T10:00:00.000Z'
const base = 'https://app.example.test/'
const markedUrl = `${base}review?example=1#overview`
const paneA = 'original-first-pane', paneB = 'original-second-pane', paneC = 'original-parked-pane'
const partition = 'original-browser-partition', viewer = 'original-viewer-partition'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
const source = {
  ...blankWorkspace('original-workspace', 'Review', 'child-folder'), info: 'Example directory and review checklist',
  lastOpenedAt: now,
  sessions: [{ id: partition, name: 'Editor', colour: roleColours[3] }, { id: viewer, name: 'Viewer', colour: roleColours[1] }],
  panes: [
    { id: paneA, label: 'Edit', startUrl: base, wakeUrl: `${base}private-resume`, context: 'Editor role', width: 390, session: partition },
    { id: paneB, label: 'Compare', startUrl: markedUrl, context: '', width: 'fill', session: partition },
    { id: paneC, label: 'Read', startUrl: base, context: '', width: 'fill', session: viewer }
  ],
  links: [{ id: 'original-link', label: 'Overview', url: markedUrl, session: partition }],
  tiling: { root: { axis: 'x', ratio: 0.42, first: { paneId: paneA }, second: { paneId: paneB } }, current: paneB, maximised: paneB }
} satisfies Workspace
const findingId = randomUUID()
const normal: ElementFinding = {
  id: findingId, workspaceId: source.id, kind: 'element', role: 'Edit', paneId: paneA, note: 'Label is unclear',
  timestamp: now, archivedAt: now, sentAt: now, screenshot: `${findingId}.png`,
  url: markedUrl, title: 'Review page', selector: '#review', tag: 'button', text: 'Submit',
  attrs: { id: 'review' }, bbox: { x: 35, y: 10, width: 128, height: 24 }, viewport: { width: 390, height: 650 },
  paneSnapshot: { id: paneA, label: 'Edit', context: 'Retained context' }
}
const sensitive: ElementFinding = {
  ...normal, id: randomUUID(), paneId: 'removed-pane', paneSnapshot: undefined, archivedAt: undefined,
  url: `${base}login`, screenshot: 'skipped: sensitive path', note: 'Clarify prompt',
  text: 'PRIVATE FIXTURE TEXT', attrs: { id: 'private-fixture-attribute' }
}
const state = initialState()
state.workspaces.push(source, blankWorkspace('sibling-workspace', 'Other review', 'root-folder'))
state.folders.push({ id: 'root-folder', name: 'Review pack', parentId: null }, { id: 'child-folder', name: 'Release', parentId: 'root-folder' })
state.findings.push(normal, sensitive, { id: randomUUID(), workspaceId: source.id, kind: 'general', note: 'Check the labels', timestamp: now })
const scope = { kind: 'folder', id: 'root-folder' } as const
const encode = (raw: unknown) => new TextEncoder().encode(JSON.stringify(raw))

function prepare(includeFindings: boolean) {
  return prepareWorkspaceFile(state, scope, includeFindings, '0.4.0', now)
}

test('round-trips folders, workspace info, shared sessions, links, tiling and parked panes without reusing identities', async () => {
  const { file, captures } = prepare(false)
  const json = await encodeWorkspaceFile(file, captures, () => { throw new Error('No screenshots requested') })
  const text = new TextDecoder().decode(json)
  for (const privateValue of [source.id, source.links[0].id, paneA, paneB, paneC, partition, viewer, 'private-resume', 'wakeUrl', 'liveWorkspaceIds', 'persist:'])
    expect(text).not.toContain(privateValue)
  const parsed = parseWorkspaceFile(json)
  expect(parsed.file.workspaces[0].sessions).toEqual([{ name: 'Editor', colour: roleColours[3] }, { name: 'Viewer', colour: roleColours[1] }])
  const { next, name } = prepareWorkspaceImport(state, parsed, null, randomUUID, now)
  expect(name).toBe('Review pack 2')
  const newFolder = next.folders.find(folder => folder.name === name)!
  const newChild = next.folders.find(folder => folder.parentId === newFolder.id)!
  expect(newChild.name).toBe('Release')
  expect(next.workspaces.find(workspace => workspace.name === 'Other review' && workspace.id !== 'sibling-workspace')?.folderId).toBe(newFolder.id)
  const imported = next.workspaces.find(workspace => workspace.folderId === newChild.id)!
  expect(imported.info).toBe(source.info)
  expect(imported.lastOpenedAt).toBeNull()
  expect(imported.panes.map(({ label, context, width, startUrl }) => ({ label, context, width, startUrl }))).toEqual(
    source.panes.map(({ label, context, width, startUrl }) => ({ label, context, width, startUrl })))
  expect(imported.panes[0].session).toBe(imported.panes[1].session)
  expect(imported.panes[2].session).not.toBe(imported.panes[0].session)
  expect(imported.links[0]).toMatchObject({ label: 'Overview', url: markedUrl, session: imported.panes[0].session })
  expect(imported.tiling).toEqual({
    root: { axis: 'x', ratio: 0.42, first: { paneId: imported.panes[0].id }, second: { paneId: imported.panes[1].id } },
    current: imported.panes[1].id, maximised: imported.panes[1].id
  })
  const serialized = JSON.stringify(imported)
  for (const key of [partition, viewer, source.id, file.workspaces[0].id, file.workspaces[0].panes[0].id])
    expect(serialized).not.toContain(`"${key}"`)
  expect(next.activeWorkspaceId).toBe(state.activeWorkspaceId)
  expect(next.liveWorkspaceIds).toEqual(state.liveWorkspaceIds)
  const loaded = stateSchema.parse(storedState(next))
  expect(loaded.workspaces.find(workspace => workspace.id === imported.id)).toEqual(imported)
  expect(loaded.liveWorkspaceIds).not.toContain(imported.id)
})

test('checks format and supported integer versions before parsing any payload', () => {
  const { file } = prepare(false)
  expect(() => parseWorkspaceFile(encode({ ...file, format: 'example.unknown' }))).toThrow(/Unknown workspace file format "example.unknown".*supported version: 1/)
  for (const version of [0, 2, '1']) {
    expect(() => parseWorkspaceFile(encode({ ...file, version }))).toThrow(`Unsupported workspace file version ${JSON.stringify(version)}. Supported version: 1.`)
  }
  const futureZip = zipSync({ 'lookover.json': encode({ ...file, version: 2 }), 'future-attachment.txt': encode('Example') })
  expect(() => parseWorkspaceFile(futureZip)).toThrow('Unsupported workspace file version 2. Supported version: 1.')
})

test('rejects unrecognized keys and invalid references throughout the manifest', () => {
  const { file } = prepare(false)
  const [first, ...other] = file.workspaces
  const ws = (changed: object) => ({ ...file, workspaces: [{ ...first, ...changed }, ...other] })
  for (const malformed of [
    { ...file, tags: [] }, { ...file, app: { ...file.app, path: 'example.txt' } },
    ws({ panes: [{ ...first.panes[0], wakeUrl: base }, ...first.panes.slice(1)] }),
    ws({ sessions: [{ ...first.sessions[0], id: partition }, ...first.sessions.slice(1)] }),
    ws({ sessions: [{ ...first.sessions[0], partition: `persist:${partition}` }, ...first.sessions.slice(1)] }),
    ws({ tiling: { ...first.tiling, root: { ...first.tiling.root, first: { paneId: first.panes[0].id, extra: 1 } } } }),
    ws({ links: [{ ...first.links[0], session: 9000 }] }), ws({ folderId: 'missing-folder' }),
    { ...file, folders: file.folders.map(folder => ({ ...folder, parentId: folder.id })) },
    ws({ panes: Array.from({ length: 17 }, (_, i) => ({ ...first.panes[0], id: `test-pane-${i}` })) }),
    ws({ panes: [{ ...first.panes[0], startUrl: 'https://example:fixture@app.example.test/' }, ...first.panes.slice(1)] })
  ]) expect(() => parseWorkspaceFile(encode(malformed))).toThrow('Invalid workspace file')
  expect(() => parseWorkspaceFile(encode({ ...file, workspaces: [{ ...first, info: 'a'.repeat(10001) }] }))).toThrow('Invalid workspace file')
  expect(() => parseWorkspaceFile(new Uint8Array(MAX_FILE_BYTES + 1))).toThrow('exceeds 64 MiB')
  expect(() => parseWorkspaceFile(new TextEncoder().encode('{'))).toThrow('valid UTF-8 JSON')
  expect(() => parseWorkspaceFile(new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow('ZIP is damaged')
})

test('excludes findings by default and round-trips opted-in PNGs without local paths or send history', async () => {
  const omitted = prepare(false)
  expect(parseWorkspaceFile(await encodeWorkspaceFile(omitted.file, omitted.captures, () => { throw new Error('Unexpected screenshot read') })).file.findings).toBeUndefined()
  const { file, captures } = prepare(true)
  const zip = await encodeWorkspaceFile(file, captures, async filename => {
    expect(filename).toBe(normal.screenshot)
    return png
  })
  const entries = unzipSync(zip)
  expect(Object.keys(entries).sort()).toEqual(['lookover.json', 'screenshots/n1.png'])
  const json = new TextDecoder().decode(entries['lookover.json'])
  for (const omitted of ['sentAt', 'archivedAt', 'paneSnapshot', 'history', 'captures/', findingId, 'PRIVATE FIXTURE TEXT', 'private-fixture-attribute'])
    expect(json).not.toContain(omitted)
  const parsed = parseWorkspaceFile(zip)
  expect(previewWorkspaceFile(state, parsed, 'token')).toMatchObject({ findings: 3, screenshots: 1, tags: 0, newTags: 0, links: 1, droppedTags: [] })
  const imported = prepareWorkspaceImport(state, parsed, null, randomUUID, now)
  const [first, second, third] = imported.next.findings.slice(state.findings.length)
  expect(first).toMatchObject({ note: normal.note, archivedAt: now, url: markedUrl, attrs: normal.attrs, text: normal.text })
  expect(first.sentAt).toBeUndefined()
  expect(first.id).not.toBe(normal.id)
  expect(first.workspaceId).not.toBe(normal.workspaceId)
  expect(first.paneId).not.toBe(normal.paneId)
  expect(first.kind === 'element' && first.screenshot).toBe(`${first.id}.png`)
  expect(Buffer.from(imported.captures.get(`${first.id}.png`)!)).toEqual(png)
  expect(second).toMatchObject({ kind: 'element', screenshot: 'skipped: sensitive path', url: `${base}login` })
  expect(second.archivedAt).toBeUndefined()
  expect(second.paneId).not.toBe(sensitive.paneId)
  expect(third).toMatchObject({ kind: 'general', note: 'Check the labels' })
  expect(third.paneId).toBeUndefined()
  expect(stateSchema.parse(storedState(imported.next)).findings.slice(-3).map(finding => finding.id)).toEqual([first.id, second.id, third.id])
})

test('rejects non-PNG, missing and unmatched attachments', async () => {
  const { file } = prepare(true)
  const entry = 'screenshots/n1.png'
  const manifest = encode(file)
  expect(() => parseWorkspaceFile(zipSync({ 'lookover.json': manifest, [entry]: encode('not a PNG') }))).toThrow('not a PNG')
  expect(() => parseWorkspaceFile(zipSync({ 'lookover.json': manifest }))).toThrow('missing a finding screenshot')
  expect(() => parseWorkspaceFile(zipSync({ 'lookover.json': manifest, [entry]: png, 'screenshots/n2.png': png }))).toThrow('without a matching finding')
})

// The ZIP reader is hand-written so it can verify sizes and checksums; each case below
// is built from a valid export or a valid fflate archive, then damaged in one way.
const bytesOf = (text: string) => new TextEncoder().encode(text)
function indexes(zip: Uint8Array, text: string): number[] {
  const found: number[] = []
  const buffer = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength)
  for (let at = buffer.indexOf(text); at >= 0; at = buffer.indexOf(text, at + 1)) found.push(at)
  return found
}
// Renames an entry in its local header and the central directory (same length).
function renameEntry(zip: Uint8Array, from: string, to: string): Uint8Array {
  expect(to.length).toBe(from.length)
  const copy = zip.slice()
  for (const at of indexes(zip, from)) copy.set(bytesOf(to), at)
  return copy
}
function centralHeader(zip: Uint8Array, name: string): number {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const at = indexes(zip, name).map(index => index - 46).find(start => start >= 0 && view.getUint32(start, true) === 0x02014b50)
  expect(at).toBeDefined()
  return at!
}
function setDeclaredSize(zip: Uint8Array, name: string, size: number): Uint8Array {
  const copy = zip.slice()
  new DataView(copy.buffer).setUint32(centralHeader(copy, name) + 24, size, true)
  return copy
}

test('the ZIP reader rejects truncated archives and entries whose size or checksum does not match', async () => {
  const { file, captures } = prepare(true)
  const zip = await encodeWorkspaceFile(file, captures, async () => png)
  expect(parseWorkspaceFile(zip).screenshots.size).toBe(1)
  for (const cut of [1, 22, Math.floor(zip.length / 2), zip.length - 4])
    expect(() => parseWorkspaceFile(zip.subarray(0, zip.length - cut))).toThrow('The workspace ZIP is damaged or incomplete.')
  const manifestSize = encode(file).length
  const jsonSize = new DataView(zip.buffer).getUint32(centralHeader(zip, 'lookover.json') + 24, true)
  expect(jsonSize).toBeGreaterThan(manifestSize)
  for (const size of [jsonSize - 1, jsonSize + 1])
    expect(() => parseWorkspaceFile(setDeclaredSize(zip, 'lookover.json', size))).toThrow('A workspace ZIP entry does not match its recorded size.')
  const corrupted = zip.slice()
  const offset = Buffer.from(corrupted.buffer).indexOf(png)
  expect(offset).toBeGreaterThan(0)
  corrupted[offset + png.length - 1] ^= 1
  expect(() => parseWorkspaceFile(corrupted)).toThrow('A workspace ZIP entry failed its checksum.')
})

test('the ZIP reader enforces entry and total size limits before and during inflation', () => {
  const manifest = encode(prepare(true).file)
  // 17 MiB of zeros deflates to a few KiB.
  const bomb = zipSync({ 'lookover.json': manifest, 'screenshots/n1.png': new Uint8Array(17 * 1024 * 1024) }, { level: 9 })
  expect(bomb.length).toBeLessThan(1024 * 1024)
  expect(() => parseWorkspaceFile(bomb)).toThrow('A workspace ZIP entry is larger than Lookover accepts.')
  // The same bomb claiming a small size stops at the claimed size instead of expanding.
  expect(() => parseWorkspaceFile(setDeclaredSize(bomb, 'screenshots/n1.png', 1024))).toThrow('A workspace ZIP entry does not match its recorded size.')
  const names = ['n1', 'n2', 'n3', 'n4', 'n5'].map(id => `screenshots/${id}.png`)
  let many: Uint8Array = zipSync({ 'lookover.json': manifest, ...Object.fromEntries(names.map(name => [name, png])) })
  for (const name of names) many = setDeclaredSize(many, name, 15 * 1024 * 1024)
  expect(() => parseWorkspaceFile(many)).toThrow('The workspace ZIP expands beyond 64 MiB.')
})

test('the ZIP reader rejects path traversal, absolute, duplicate and unexpected entry names', () => {
  const manifest = encode(prepare(true).file)
  const traversal = renameEntry(zipSync({ 'lookover.json': manifest, 'xx/screenshots/n1.png': png }), 'xx/screenshots/n1.png', '../screenshots/n1.png')
  const absolute = renameEntry(zipSync({ 'lookover.json': manifest, 'xscreenshots/n1.png': png }), 'xscreenshots/n1.png', '/screenshots/n1.png')
  const windows = zipSync({ 'lookover.json': manifest, 'screenshots\\n1.png': png })
  for (const zip of [traversal, absolute, windows, zipSync({ 'lookover.json': manifest, 'screenshots/n1.png': png, 'extra.txt': png })])
    expect(() => parseWorkspaceFile(zip)).toThrow('The workspace ZIP contains an unexpected entry name.')
  const duplicate = renameEntry(zipSync({ 'lookover.json': manifest, 'screenshots/n1.png': png, 'screenshots/n9.png': png }), 'screenshots/n9.png', 'screenshots/n1.png')
  expect(() => parseWorkspaceFile(duplicate)).toThrow('The workspace ZIP contains the same entry twice.')
})

const pr = 'https://github.com/example-org/example-app/pull/12'
const issue = 'https://linear.app/example/issue/ABC-123/fix-checkout-total'
const sourceRegistry: TagRegistry = {
  namespaces: [{ id: 'ns-severity', name: 'severity', exclusive: false, colour: roleColours[0] }, { id: 'ns-env', name: 'env', exclusive: true }],
  tags: [
    { id: 'tag-high', namespaceId: 'ns-severity', name: 'high', colour: roleColours[1] },
    { id: 'tag-low', namespaceId: 'ns-severity', name: 'low' },
    { id: 'tag-staging', namespaceId: 'ns-env', name: 'staging' },
    { id: 'tag-flaky', namespaceId: null, name: 'flaky', colour: roleColours[2] },
    { id: 'tag-unused', namespaceId: null, name: 'unused' },
    { id: 'tag-triage', namespaceId: null, name: 'triage' }
  ]
}
const taggedState: AppState = {
  ...state, tagRegistry: sourceRegistry,
  workspaces: state.workspaces.map(workspace => workspace.id !== source.id ? workspace : {
    ...workspace, tags: ['tag-high'],
    panes: workspace.panes.map(pane => pane.id === paneA ? { ...pane, tags: ['tag-staging', 'tag-flaky'] } : pane)
  }),
  findings: state.findings.map(finding => finding.id !== normal.id ? finding : {
    ...finding, tags: ['tag-high', 'tag-low', 'tag-triage'],
    links: [{ id: 'source-link-1', url: issue }, { id: 'source-link-2', url: pr, label: 'Fix' }]
  })
}
const prepareTagged = (includeFindings: boolean) => prepareWorkspaceFile(taggedState, scope, includeFindings, '0.4.0', now)

test('exports only the tags the exported items use, by name, and finding links without IDs', () => {
  const plain = prepareTagged(false).file
  expect(plain.tags).toEqual({
    namespaces: [{ name: 'severity', exclusive: false, colour: roleColours[0] }, { name: 'env', exclusive: true }],
    tags: [{ namespace: 'severity', name: 'high', colour: roleColours[1] }, { namespace: 'env', name: 'staging' }, { namespace: null, name: 'flaky', colour: roleColours[2] }]
  })
  const workspace = plain.workspaces.find(item => item.name === source.name)!
  expect(workspace.tags).toEqual(['severity:high'])
  expect(workspace.panes[0].tags).toEqual(['env:staging', 'flaky'])
  expect(plain.workspaces.find(item => item.name === 'Other review')!.tags).toBeUndefined()
  const { file } = prepareTagged(true)
  expect(file.tags!.tags.map(tag => tag.name)).toEqual(['high', 'low', 'staging', 'flaky', 'triage'])
  const finding = file.findings!.find(item => item.note === normal.note)!
  expect(finding.tags).toEqual(['severity:high', 'severity:low', 'triage'])
  expect(finding.links).toEqual([{ url: issue }, { url: pr, label: 'Fix' }])
  const text = JSON.stringify(file)
  for (const id of [...sourceRegistry.tags, ...sourceRegistry.namespaces].map(item => item.id).concat('source-link-1', 'source-link-2', 'unused'))
    expect(text).not.toContain(id)
})

test('import merges tags by name, keeps local settings, reports dropped exclusive values and gives links new IDs', async () => {
  const { file, captures } = prepareTagged(true)
  const parsed = parseWorkspaceFile(await encodeWorkspaceFile(file, captures, async () => png))
  const local: AppState = {
    ...initialState(),
    tagRegistry: { namespaces: [{ id: 'local-severity', name: 'Severity', exclusive: true, colour: roleColours[5] }], tags: [{ id: 'local-flaky', namespaceId: null, name: 'FLAKY' }] }
  }
  const dropped = [{ item: 'Finding “Label is unclear” in Review', tag: 'Severity:low', kept: 'Severity:high' }]
  expect(previewWorkspaceFile(local, parsed, 'token')).toMatchObject({ tags: 5, newTags: 4, links: 3, droppedTags: dropped })
  const { next, droppedTags } = prepareWorkspaceImport(local, parsed, null, randomUUID, now)
  expect(droppedTags).toEqual(dropped)
  const registry = next.tagRegistry
  expect(registry.namespaces.map(({ name, exclusive, colour }) => ({ name, exclusive, colour }))).toEqual([
    { name: 'Severity', exclusive: true, colour: roleColours[5] }, { name: 'env', exclusive: true, colour: undefined }])
  expect(registry.tags.map(tag => [tagNames(registry, [tag.id])[0], tag.colour])).toEqual([
    ['FLAKY', undefined], ['Severity:high', roleColours[1]], ['Severity:low', undefined], ['env:staging', undefined], ['triage', undefined]])
  const workspace = next.workspaces.find(item => item.name === source.name)!
  expect(tagNames(registry, workspace.tags)).toEqual(['Severity:high'])
  expect(tagNames(registry, workspace.panes[0].tags)).toEqual(['FLAKY', 'env:staging'])
  expect(next.workspaces.find(item => item.name === 'Other review')!.tags).toBeUndefined()
  const finding = next.findings.find(item => item.note === normal.note)!
  expect(tagNames(registry, finding.tags)).toEqual(['Severity:high', 'triage'])
  expect(finding.links!.map(({ url, label }) => ({ url, label }))).toEqual([{ url: issue, label: undefined }, { url: pr, label: 'Fix' }])
  expect(finding.links!.map(link => link.id)).not.toContain('source-link-1')
  expect(finding.kind === 'element' && finding.url).toBe(markedUrl)
  expect(stateSchema.parse(storedState(next)).tagRegistry).toEqual(registry)
})

test('rejects tags the file does not define or use, broken exclusivity and links review:links would refuse', () => {
  const { file } = prepareTagged(true)
  const [first, ...other] = file.workspaces
  const ws = (changed: object) => ({ ...file, workspaces: [{ ...first, ...changed }, ...other] })
  const tags = file.tags!
  const finding = (changed: object) => ({ ...file, findings: file.findings!.map(item => item.note === normal.note ? { ...item, ...changed } : item) })
  const cases: [unknown, string][] = [
    [ws({ tags: ['severity:urgent'] }), 'An item uses a tag that the file does not define.'],
    [ws({ tags: ['tag-high'] }), 'An item uses a tag that the file does not define.'],
    [ws({ tags: ['Severity:high'] }), 'An item uses a tag that the file does not define.'],
    [ws({ tags: [] }), 'Omit empty lists.'],
    [ws({ tags: ['severity:high', 'severity:high'] }), 'An item has the same tag twice.'],
    [{ ...file, tags: { ...tags, tags: [...tags.tags, { namespace: null, name: 'unused' }] } }, 'no exported item uses'],
    [{ ...file, tags: { ...tags, namespaces: [...tags.namespaces, { name: 'area', exclusive: false }] } }, 'no exported item uses'],
    [{ ...file, tags: { ...tags, namespaces: [...tags.namespaces, { name: 'SEVERITY', exclusive: false }] } }, 'is used twice'],
    [{ ...file, tags: { ...tags, tags: [...tags.tags, { namespace: 'env', name: 'prod' }] }, workspaces: [{ ...first, panes: first.panes.map((pane, i) => i ? pane : { ...pane, tags: ['env:staging', 'env:prod', 'flaky'] }) }, ...other] }, 'env is exclusive'],
    [{ ...file, tags: { ...tags, tags: [...tags.tags, { namespace: 'missing', name: 'value' }] } }, 'namespace that is not defined'],
    [{ ...file, tags: { ...tags, tags: [{ ...tags.tags[0], id: 'tag-high' }, ...tags.tags.slice(1)] } }, 'Unexpected fields.'],
    [finding({ links: [{ url: 'https://reviewer:secret@app.example.test/' }] }), 'Remove the username or password'],
    [finding({ links: [{ url: 'javascript:alert(1)' }] }), 'Links must start with https:// or http://.'],
    [finding({ links: [{ url: 'HTTPS://Docs.Example.test' }] }), 'not normalised'],
    [finding({ links: [{ url: pr }, { url: pr }] }), 'the same link twice'],
    [finding({ links: Array.from({ length: 21 }, (_, i) => ({ url: `${pr}?n=${i}` })) }), 'at most 20 entries'],
    [finding({ links: [{ id: 'source-link-1', url: pr }] }), 'Unexpected fields.']
  ]
  for (const [malformed, message] of cases) expect(() => parseWorkspaceFile(encode(malformed))).toThrow(message)
})
