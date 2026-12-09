import { describe, expect, test } from 'bun:test'
import { agentFinding } from '../src/shared/agent-view'
import { DEFAULT_WORKSPACE_ID, storedState } from '../src/shared/library'
import { copyPane, initialState, prepareExport, renderMarkdown } from '../src/shared/logic'
import { roleColours, type AppState, type GeneralFinding, type Pane, type TagCommand } from '../src/shared/model'
import { stateSchema, tagCommandSchema } from '../src/shared/schema'
import { applyTagCommand, findTagText, matchesTags, parseTagText, sortByNamespace, tagNames, tagUsage } from '../src/shared/tags'

const first = '6f1d3c55-87a4-4f0e-9a43-6f7f0b1d2a01'
const second = '6f1d3c55-87a4-4f0e-9a43-6f7f0b1d2a02'
const third = '6f1d3c55-87a4-4f0e-9a43-6f7f0b1d2a03'
const pane: Pane = { id: 'admin', label: 'Admin', startUrl: 'https://app.example.test/', session: 'admin', width: 'fill', context: '' }
const note = (id: string): GeneralFinding => ({
  kind: 'general', id, workspaceId: DEFAULT_WORKSPACE_ID, note: `Note ${id.slice(-2)}`, timestamp: '2026-12-04T00:00:00.000Z', paneId: 'admin'
})

function fixture(): AppState {
  const base = initialState()
  const workspace = { ...base.workspaces[0], panes: [pane], sessions: [{ id: 'admin', name: 'Admin session', colour: roleColours[0] }] }
  return { ...base, workspaces: [workspace], panes: [pane], findings: [note(first), note(second), note(third)] }
}
function runner() {
  let count = 0
  const id = () => `tag-${++count}`
  return (state: AppState, ...commands: TagCommand[]) =>
    commands.reduce((next, command) => applyTagCommand(next, tagCommandSchema.parse(command), id), state)
}
const finding = { kind: 'finding', id: first } as const
const other = { kind: 'finding', id: second } as const
const paneTarget = { kind: 'pane', id: 'admin' } as const
const workspaceTarget = { kind: 'workspace', id: DEFAULT_WORKSPACE_ID } as const
const tagsOf = (state: AppState, id: string) => tagNames(state.tagRegistry, state.findings.find(item => item.id === id)?.tags)
const tagId = (state: AppState, text: string) => findTagText(state.tagRegistry, text)!.id

describe('tag names', () => {
  test('parses plain and namespaced tags, trimming each part', () => {
    expect(parseTagText('flaky')).toEqual({ namespace: null, name: 'flaky' })
    expect(parseTagText('  Severity :  High ')).toEqual({ namespace: 'Severity', name: 'High' })
    expect(parseTagText('x'.repeat(40))).toEqual({ namespace: null, name: 'x'.repeat(40) })
    for (const text of ['', '  ', 'a:b:c', ':high', 'severity:', 'x'.repeat(41), `env:${'y'.repeat(41)}`, 'bad\u0007name'])
      expect(() => parseTagText(text)).toThrow()
  })

  test('names are unique case-insensitively and display as typed', () => {
    const run = runner()
    const state = run(fixture(), { kind: 'create', text: 'Severity:High', target: finding })
    expect(tagsOf(state, first)).toEqual(['Severity:High'])
    expect(() => run(state, { kind: 'create', text: 'severity:HIGH' })).toThrow('The tag Severity:High already exists.')
    expect(() => run(state, { kind: 'createNamespace', name: 'SEVERITY', exclusive: false, colour: null })).toThrow('already exists')
    // Typing a different case while tagging reuses the existing tag instead of creating a twin.
    const reused = run(state, { kind: 'create', text: 'severity:high', target: other })
    expect(reused.tagRegistry.tags).toHaveLength(1)
    expect(tagsOf(reused, second)).toEqual(['Severity:High'])
    const withLow = run(reused, { kind: 'create', text: 'severity:low' })
    expect(() => run(withLow, { kind: 'editTag', id: tagId(withLow, 'severity:low'), name: 'HIGH', colour: null })).toThrow('already exists')
    // The same value name may exist in another namespace and as a plain tag.
    const spread = run(withLow, { kind: 'create', text: 'priority:high' }, { kind: 'create', text: 'high' })
    expect(spread.tagRegistry.tags.map(tag => tag.name)).toEqual(['High', 'low', 'high', 'high'])
  })

  test('create on the fly makes a non-exclusive namespace once', () => {
    const run = runner()
    const state = run(fixture(), { kind: 'create', text: 'env:staging', target: paneTarget }, { kind: 'create', text: 'ENV:prod', target: paneTarget })
    expect(state.tagRegistry.namespaces).toEqual([{ id: 'tag-1', name: 'env', exclusive: false }])
    expect(tagNames(state.tagRegistry, state.workspaces[0].panes[0].tags)).toEqual(['env:staging', 'env:prod'])
    expect(state.panes[0].tags).toEqual(state.workspaces[0].panes[0].tags)
  })
})

describe('exclusive namespaces', () => {
  test('applying a value replaces the item’s other value in the namespace only', () => {
    const run = runner()
    let state = run(fixture(),
      { kind: 'createNamespace', name: 'severity', exclusive: true, colour: roleColours[1] },
      { kind: 'create', text: 'severity:high', target: finding },
      { kind: 'create', text: 'flaky', target: finding },
      { kind: 'create', text: 'severity:low', target: finding })
    expect(tagsOf(state, first)).toEqual(['flaky', 'severity:low'])
    state = run(state, { kind: 'apply', target: finding, tagId: tagId(state, 'severity:high') })
    expect(tagsOf(state, first)).toEqual(['severity:high', 'flaky'])
    // Re-applying a held tag changes nothing.
    expect(run(state, { kind: 'apply', target: finding, tagId: tagId(state, 'severity:high') })).toBe(state)
  })

  test('making a namespace exclusive is refused while items hold several values', () => {
    const run = runner()
    let state = run(fixture(),
      { kind: 'create', text: 'env:staging', target: finding }, { kind: 'create', text: 'env:prod', target: finding },
      { kind: 'apply', target: paneTarget, tagId: 'tag-2' }, { kind: 'apply', target: paneTarget, tagId: 'tag-3' },
      { kind: 'apply', target: other, tagId: 'tag-2' })
    const namespace = state.tagRegistry.namespaces[0]
    const exclusive = { kind: 'editNamespace', id: namespace.id, name: 'env', exclusive: true, colour: null } as const
    expect(() => run(state, exclusive)).toThrow("env can't be exclusive: 2 items have more than one env tag")
    state = run(state, { kind: 'remove', target: finding, tagId: 'tag-3' }, { kind: 'remove', target: paneTarget, tagId: 'tag-2' })
    state = run(state, exclusive)
    expect(state.tagRegistry.namespaces[0].exclusive).toBe(true)
    expect(tagsOf(state, first)).toEqual(['env:staging'])
  })
})

describe('rename and delete', () => {
  function tagged() {
    const run = runner()
    const state = run(fixture(),
      { kind: 'create', text: 'severity:high', target: finding }, { kind: 'create', text: 'flaky', target: finding },
      { kind: 'apply', target: paneTarget, tagId: 'tag-2' }, { kind: 'apply', target: workspaceTarget, tagId: 'tag-2' },
      { kind: 'create', text: 'severity:low', target: other })
    return { run, state }
  }

  test('rename keeps item IDs and updates every item’s display name', () => {
    const { run, state } = tagged()
    const renamed = run(state,
      { kind: 'editTag', id: 'tag-2', name: 'Critical', colour: roleColours[3] },
      { kind: 'editNamespace', id: 'tag-1', name: 'Impact', exclusive: false, colour: null })
    expect(renamed.findings.map(item => item.tags)).toEqual(state.findings.map(item => item.tags))
    expect(tagsOf(renamed, first)).toEqual(['Impact:Critical', 'flaky'])
    expect(tagNames(renamed.tagRegistry, renamed.workspaces[0].tags)).toEqual(['Impact:Critical'])
    expect(() => run(state, { kind: 'editTag', id: 'tag-3', name: 'FLAKY', colour: null })).not.toThrow()
    expect(() => run(state, { kind: 'editTag', id: 'tag-2', name: 'a:b', colour: null })).toThrow('single colon')
  })

  test('delete removes the tag from findings, panes and workspaces after a matching count', () => {
    const { run, state } = tagged()
    expect(tagUsage(state, new Set(['tag-2']))).toEqual({ findings: 1, panes: 1, workspaces: 1 })
    expect(() => run(state, { kind: 'deleteTag', id: 'tag-2', uses: 2 })).toThrow('Tag use changed')
    const deleted = run(state, { kind: 'deleteTag', id: 'tag-2', uses: 3 })
    expect(deleted.tagRegistry.tags.map(tag => tag.id)).not.toContain('tag-2')
    expect(tagsOf(deleted, first)).toEqual(['flaky'])
    expect(deleted.workspaces[0].panes[0].tags).toBeUndefined()
    expect(deleted.panes[0].tags).toBeUndefined()
    expect(deleted.workspaces[0].tags).toBeUndefined()
    expect(stateSchema.parse(JSON.parse(JSON.stringify(storedState(deleted)))).findings.map(item => item.tags)).toEqual([['tag-3'], ['tag-4'], undefined])
  })

  test('deleting a namespace deletes its tags everywhere and keeps the rest', () => {
    const { run, state } = tagged()
    expect(tagUsage(state, new Set(['tag-2', 'tag-4']))).toEqual({ findings: 2, panes: 1, workspaces: 1 })
    const deleted = run(state, { kind: 'deleteNamespace', id: 'tag-1', uses: 4 })
    expect(deleted.tagRegistry).toEqual({ namespaces: [], tags: [{ id: 'tag-3', namespaceId: null, name: 'flaky' }] })
    expect(deleted.findings.map(item => item.tags)).toEqual([['tag-3'], undefined, undefined])
    expect(deleted.workspaces[0].tags).toBeUndefined()
  })
})

describe('stored state', () => {
  test('old state loads with an empty registry and untagged items', () => {
    const { tagRegistry: _registry, panes: _panes, tiling: _tiling, liveWorkspaceIds: _live, ...old } = initialState()
    const loaded = stateSchema.parse(JSON.parse(JSON.stringify({ ...old, findings: [note(first)].map(({ paneId: _pane, ...item }) => item) })))
    expect(loaded.tagRegistry).toEqual({ namespaces: [], tags: [] })
    expect(loaded.findings[0].tags).toBeUndefined()
    expect(loaded.workspaces[0].tags).toBeUndefined()
  })

  test('tagged state round-trips and invalid tag data is refused', () => {
    const run = runner()
    const state = run({ ...initialState(), findings: [{ ...note(first), paneId: undefined }] },
      { kind: 'createNamespace', name: 'severity', exclusive: true, colour: null },
      { kind: 'create', text: 'severity:high', target: finding }, { kind: 'create', text: 'severity:low', target: workspaceTarget })
    const disk = JSON.parse(JSON.stringify(storedState(state)))
    expect(stateSchema.parse(disk)).toEqual(state)
    const both = ['tag-2', 'tag-3']
    for (const invalid of [
      { ...disk, findings: [{ ...disk.findings[0], tags: both }] },
      { ...disk, findings: [{ ...disk.findings[0], tags: ['missing'] }] },
      { ...disk, findings: [{ ...disk.findings[0], tags: [] }] },
      { ...disk, workspaces: [{ ...disk.workspaces[0], tags: ['tag-2', 'tag-2'] }] },
      { ...disk, tagRegistry: { ...disk.tagRegistry, tags: [...disk.tagRegistry.tags, { id: 'tag-9', namespaceId: 'tag-1', name: 'HIGH' }] } },
      { ...disk, tagRegistry: { ...disk.tagRegistry, tags: [{ id: 'tag-9', namespaceId: 'nowhere', name: 'x' }] } }
    ]) expect(stateSchema.safeParse(invalid).success).toBe(false)
  })
})

describe('filter, sort and hand-off', () => {
  test('filters need every condition and a namespace condition matches any value', () => {
    const run = runner()
    const state = run(fixture(),
      { kind: 'create', text: 'severity:high', target: finding }, { kind: 'create', text: 'flaky', target: finding },
      { kind: 'create', text: 'severity:low', target: other }, { kind: 'apply', target: other, tagId: 'tag-3' })
    const shown = (conditions: Parameters<typeof matchesTags>[2]) =>
      state.findings.filter(item => matchesTags(state.tagRegistry, item.tags, conditions)).map(item => item.id)
    expect(shown([])).toEqual([first, second, third])
    expect(shown([{ tagId: 'tag-3' }])).toEqual([first, second])
    expect(shown([{ tagId: 'tag-3' }, { tagId: 'tag-2' }])).toEqual([first])
    expect(shown([{ namespaceId: 'tag-1' }])).toEqual([first, second])
    expect(shown([{ namespaceId: 'tag-1' }, { tagId: 'tag-4' }])).toEqual([second])
    // Value order is registry order (high, then low); untagged items go last, stable otherwise.
    const reversed = [...state.findings].reverse()
    expect(sortByNamespace(state.tagRegistry, reversed, 'tag-1').map(item => item.id)).toEqual([first, second, third])
  })

  test('exports, copies and agent reads carry tag names, not IDs', () => {
    const run = runner()
    const state = run(fixture(),
      { kind: 'create', text: 'severity:high', target: finding }, { kind: 'create', text: 'env:staging', target: paneTarget })
    const prepared = prepareExport([state.findings[0]], state.workspaces, state.tagRegistry)
    expect(prepared.findings[0].tags).toEqual(['severity:high'])
    expect(prepared.panes[0].tags).toEqual(['env:staging'])
    const markdown = renderMarkdown(prepared.findings, '2026-12-04T00:00:00.000Z', undefined, prepared.panes, undefined,
      [{ id: DEFAULT_WORKSPACE_ID, name: 'My workspace', info: '', tags: ['release:beta'] }])
    expect(markdown).toContain('Tags: severity:high')
    expect(markdown).toContain('My workspace\nTags: release:beta\n~~~')
    expect(markdown).not.toContain('tag-2')
    expect(agentFinding(state, state.findings[0])).toMatchObject({ tags: ['severity:high'], paneTags: ['env:staging'] })
    expect(agentFinding(state, state.findings[1]).tags).toBeUndefined()
    expect(copyPane(state.panes[0], state.panes, 'copy', pane.startUrl).tags).toBeUndefined()
  })
})
