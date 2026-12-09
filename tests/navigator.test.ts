import { describe, expect, test } from 'bun:test'
import { blankWorkspace } from '../src/shared/library'
import { initialState, matchesStage } from '../src/shared/logic'
import { roleColours, type AppState, type Finding, type GeneralFinding, type Pane, type Workspace } from '../src/shared/model'
import { defaultNavigatorFilter, findNode, navigatorTree, visibleRows, type NavigatorFilter, type NavigatorNode } from '../src/shared/navigator'

const pane = (id: string, label: string, tags?: string[]): Pane =>
  ({ id, label, startUrl: 'https://app.example.test/', session: 'main', width: 'fill', context: '', tags })
const workspace = (id: string, name: string, folderId: string | null, panes: Pane[], tags?: string[]): Workspace =>
  ({ ...blankWorkspace(id, name, folderId), panes, sessions: [{ id: 'main', name: 'Main', colour: roleColours[0] }], tags })
let clock = 0
const note = (id: string, workspaceId: string | null, paneId?: string, extra: Partial<GeneralFinding> = {}): GeneralFinding => ({
  kind: 'general', id, workspaceId, paneId, note: `Note ${id}`, timestamp: new Date(Date.UTC(2026, 11, 1, 0, clock++)).toISOString(), ...extra
})

function fixture(): AppState {
  const base = initialState()
  const alpha = workspace('alpha', 'Alpha', null, [pane('admin', 'Admin', ['t-env']), pane('viewer', 'Viewer')], ['t-release'])
  const beta = workspace('beta', 'Beta app', 'nested', [pane('beta-pane', 'Beta pane')])
  const zulu = workspace('zulu', 'Zulu', null, [pane('zulu-pane', 'Zulu pane')])
  const findings: Finding[] = [
    note('a1', 'alpha', 'admin', { tags: ['t-high'] }),
    note('a2', 'alpha', 'admin', { exportedAt: '2026-12-02T00:00:00.000Z' }),
    note('a3', 'alpha', undefined),
    note('a4', 'alpha', 'gone', { paneSnapshot: { id: 'gone', label: 'Old pane', context: '' } }),
    note('a5', 'alpha', 'viewer', { archivedAt: '2026-12-03T00:00:00.000Z' }),
    note('b1', 'beta', 'beta-pane', { tags: ['t-high'] }),
    note('u1', null, undefined, { tags: ['t-high'] })
  ]
  return {
    ...base, workspaces: [zulu, beta, alpha], activeWorkspaceId: 'alpha', panes: alpha.panes,
    folders: [{ id: 'nested', name: 'Nested', parentId: 'clients' }, { id: 'clients', name: 'Clients', parentId: null }],
    findings,
    tagRegistry: {
      namespaces: [{ id: 'ns-severity', name: 'severity', exclusive: false }],
      tags: [{ id: 't-high', namespaceId: 'ns-severity', name: 'high' }, { id: 't-env', namespaceId: null, name: 'staging' }, { id: 't-release', namespaceId: null, name: 'beta' }]
    }
  }
}
type Shape = [string, number, Shape[]?]
function shape(nodes: readonly NavigatorNode[]): Shape[] {
  return nodes.map(node => node.kind === 'finding' ? [node.key, node.count] : [node.key, node.count, shape(node.children)])
}
const tree = (filter: Partial<NavigatorFilter> = {}) => navigatorTree(fixture(), { ...defaultNavigatorFilter(), ...filter })

describe('navigator tree', () => {
  test('nests folders, workspaces, panes and findings with counts and the three note groups', () => {
    expect(shape(tree())).toEqual([
      ['folder:clients', 1, [['folder:nested', 1, [['workspace:beta', 1, [['pane:beta-pane', 1, [['finding:b1', 1]]]]]]]]],
      ['workspace:alpha', 4, [
        ['pane:admin', 2, [['finding:a2', 1], ['finding:a1', 1]]],
        ['pane:viewer', 0, []],
        ['notes:alpha', 1, [['finding:a3', 1]]],
        ['removed:alpha', 1, [['finding:a4', 1]]]
      ]],
      ['workspace:zulu', 0, [['pane:zulu-pane', 0, []]]],
      ['unfiled', 1, [['finding:u1', 1]]]
    ])
  })

  test('status and archive filters prune empty nodes and recount', () => {
    expect(shape(tree({ stage: 'sent' }))).toEqual([['workspace:alpha', 1, [['pane:admin', 1, [['finding:a2', 1]]]]]])
    expect(shape(tree({ archive: 'archived' }))).toEqual([['workspace:alpha', 1, [['pane:viewer', 1, [['finding:a5', 1]]]]]])
    const all = tree({ archive: 'all', stage: 'unsent' })
    expect(findNode(all, 'workspace:alpha')!.node.count).toBe(4)
    expect(findNode(all, 'workspace:zulu')).toBeUndefined()
    expect(tree({ stage: 'resolved' })).toEqual([])
  })

  test('tag conditions are AND and include the pane and workspace tags', () => {
    expect(shape(tree({ tags: [{ tagId: 't-high' }] }))).toEqual([
      ['folder:clients', 1, [['folder:nested', 1, [['workspace:beta', 1, [['pane:beta-pane', 1, [['finding:b1', 1]]]]]]]]],
      ['workspace:alpha', 1, [['pane:admin', 1, [['finding:a1', 1]]]]],
      ['unfiled', 1, [['finding:u1', 1]]]
    ])
    // A pane tag finds every finding under that pane; a workspace tag finds every finding in it.
    expect(shape(tree({ tags: [{ tagId: 't-env' }] }))).toEqual([['workspace:alpha', 2, [['pane:admin', 2, [['finding:a2', 1], ['finding:a1', 1]]]]]])
    expect(findNode(tree({ tags: [{ tagId: 't-release' }] }), 'workspace:alpha')!.node.count).toBe(4)
    expect(shape(tree({ tags: [{ tagId: 't-env' }, { namespaceId: 'ns-severity' }] }))).toEqual([['workspace:alpha', 1, [['pane:admin', 1, [['finding:a1', 1]]]]]])
  })

  test('shares the rail stage predicate', () => {
    const [sent] = fixture().findings.filter(item => item.id === 'a2')
    expect(matchesStage(sent, 'sent')).toBe(true)
    expect(matchesStage(sent, 'unsent')).toBe(false)
    expect(matchesStage(sent, 'all')).toBe(true)
  })

  test('visible rows follow expansion; findNode reports ancestors', () => {
    const nodes = tree()
    expect(visibleRows(nodes, new Set()).map(row => row.node.key)).toEqual(['folder:clients', 'workspace:alpha', 'workspace:zulu', 'unfiled'])
    const rows = visibleRows(nodes, new Set(['workspace:alpha', 'pane:admin', 'pane:viewer']))
    expect(rows.map(row => [row.node.key, row.level, row.parent ?? null, row.position, row.size])).toEqual([
      ['folder:clients', 1, null, 1, 4],
      ['workspace:alpha', 1, null, 2, 4],
      ['pane:admin', 2, 'workspace:alpha', 1, 4],
      ['finding:a2', 3, 'pane:admin', 1, 2],
      ['finding:a1', 3, 'pane:admin', 2, 2],
      ['pane:viewer', 2, 'workspace:alpha', 2, 4],
      ['notes:alpha', 2, 'workspace:alpha', 3, 4],
      ['removed:alpha', 2, 'workspace:alpha', 4, 4],
      ['workspace:zulu', 1, null, 3, 4],
      ['unfiled', 1, null, 4, 4]
    ])
    expect(findNode(nodes, 'finding:b1')!.ancestors).toEqual(['folder:clients', 'folder:nested', 'workspace:beta', 'pane:beta-pane'])
  })

  test('builds quickly for 50 workspaces and 400 findings', () => {
    const base = fixture()
    const workspaces = Array.from({ length: 50 }, (_, index) =>
      workspace(`ws-${index}`, `Workspace ${index}`, null, Array.from({ length: 4 }, (_, item) => pane(`p-${index}-${item}`, `Pane ${item}`))))
    const findings = Array.from({ length: 400 }, (_, index) => note(`f-${index}`, `ws-${index % 50}`, index % 5 ? `p-${index % 50}-${index % 4}` : undefined, { tags: index % 3 ? [] : ['t-high'] }))
    const large = { ...base, workspaces, folders: [], findings }
    navigatorTree(large, defaultNavigatorFilter())
    const started = performance.now()
    const all = navigatorTree(large, defaultNavigatorFilter())
    const filtered = navigatorTree(large, { ...defaultNavigatorFilter(), tags: [{ tagId: 't-high' }] })
    expect(performance.now() - started).toBeLessThan(50)
    expect(all.reduce((total, node) => total + node.count, 0)).toBe(400)
    expect(filtered.reduce((total, node) => total + node.count, 0)).toBe(134)
  })
})
