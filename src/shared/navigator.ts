import type { FindingStage } from './agent-types'
import { matchesFinding, matchesStage } from './logic'
import type { AppState, Finding, FindingFilter, Pane, TagCondition, Workspace, WorkspaceFolder } from './model'
import { matchesTags } from './tags'

// The Navigator's tree: folders → workspaces → panes → findings, plus "Workspace notes" (general notes
// without a pane), "Removed panes" (findings whose pane is gone) and root "Unfiled notes". Every node
// counts the findings under it that match the filters. Building it is pure so the shell only renders.

/** Navigator filters are view state; tag conditions use the shared AND semantics. */
export interface NavigatorFilter {
  archive: FindingFilter['archive']
  stage: FindingStage | 'all'
  tags: TagCondition[]
}
export const defaultNavigatorFilter = (): NavigatorFilter => ({ archive: 'active', stage: 'all', tags: [] })

interface NodeBase { key: string; count: number }
export interface FindingNode extends NodeBase { kind: 'finding'; finding: Finding; workspace?: Workspace; pane?: Pane }
export interface GroupNode extends NodeBase { kind: 'workspaceNotes' | 'removedPanes'; workspace: Workspace; children: FindingNode[] }
export interface PaneNode extends NodeBase { kind: 'pane'; workspace: Workspace; pane: Pane; children: FindingNode[] }
export interface WorkspaceNode extends NodeBase { kind: 'workspace'; workspace: Workspace; children: (PaneNode | GroupNode)[] }
export interface FolderNode extends NodeBase { kind: 'folder'; folder: WorkspaceFolder; children: (FolderNode | WorkspaceNode)[] }
export interface UnfiledNode extends NodeBase { kind: 'unfiled'; children: FindingNode[] }
export type NavigatorNode = FolderNode | WorkspaceNode | PaneNode | GroupNode | UnfiledNode | FindingNode

export const findingKey = (id: string) => `finding:${id}`
export const workspaceKey = (id: string) => `workspace:${id}`
export const paneKey = (id: string) => `pane:${id}`
export const folderKey = (id: string) => `folder:${id}`
export const UNFILED_KEY = 'unfiled'

/** True when the filters differ from the default view; filtering hides nodes without matching findings. */
export function isFiltering(filter: NavigatorFilter): boolean {
  return filter.archive !== 'active' || filter.stage !== 'all' || filter.tags.length > 0
}

export function nodeChildren(node: NavigatorNode): readonly NavigatorNode[] {
  return node.kind === 'finding' ? [] : node.children
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)
const sum = (nodes: readonly NodeBase[]): number => nodes.reduce((total, node) => total + node.count, 0)

/**
 * Builds the tree for the current state and filters. Folders and workspaces sort by name like the
 * Library, panes keep their workspace order and findings are newest first like the rail.
 * A finding matches the tag conditions with its own tags together with its pane's and workspace's
 * tags, so a pane or workspace tag finds the findings under it.
 */
export function navigatorTree(state: Pick<AppState, 'findings' | 'workspaces' | 'folders' | 'tagRegistry'>, filter: NavigatorFilter): NavigatorNode[] {
  const filtering = isFiltering(filter)
  const status: FindingFilter = { archive: filter.archive, status: 'all', kind: 'all', query: '' }
  const matches = (finding: Finding, ...tags: (readonly string[] | undefined)[]): boolean =>
    matchesFinding(finding, status) && matchesStage(finding, filter.stage) &&
    (!filter.tags.length || matchesTags(state.tagRegistry, tags.flatMap(ids => ids ?? []), filter.tags))
  const byWorkspace = new Map<string | null, Finding[]>()
  for (let index = state.findings.length - 1; index >= 0; index--) {
    const finding = state.findings[index]
    const list = byWorkspace.get(finding.workspaceId)
    if (list) list.push(finding)
    else byWorkspace.set(finding.workspaceId, [finding])
  }

  function workspaceNode(workspace: Workspace): WorkspaceNode | undefined {
    const panes = new Map(workspace.panes.map(pane => [pane.id, [] as FindingNode[]]))
    const notes: FindingNode[] = []
    const removed: FindingNode[] = []
    for (const finding of byWorkspace.get(workspace.id) ?? []) {
      const pane = finding.paneId ? workspace.panes.find(item => item.id === finding.paneId) : undefined
      if (!matches(finding, finding.tags, pane?.tags, workspace.tags)) continue
      const node: FindingNode = { kind: 'finding', key: findingKey(finding.id), count: 1, finding, workspace, pane }
      if (pane) panes.get(pane.id)!.push(node)
      else (finding.paneId ? removed : notes).push(node)
    }
    const children: (PaneNode | GroupNode)[] = workspace.panes
      .map((pane): PaneNode => ({ kind: 'pane', key: paneKey(pane.id), workspace, pane, children: panes.get(pane.id)!, count: panes.get(pane.id)!.length }))
      .filter(node => !filtering || node.count)
    if (notes.length) children.push({ kind: 'workspaceNotes', key: `notes:${workspace.id}`, workspace, children: notes, count: notes.length })
    if (removed.length) children.push({ kind: 'removedPanes', key: `removed:${workspace.id}`, workspace, children: removed, count: removed.length })
    const count = sum(children)
    return filtering && !count ? undefined : { kind: 'workspace', key: workspaceKey(workspace.id), workspace, children, count }
  }

  const folders = [...state.folders].sort(byName)
  const workspaces = [...state.workspaces].sort(byName)
  function branch(parentId: string | null): (FolderNode | WorkspaceNode)[] {
    const nodes: (FolderNode | WorkspaceNode)[] = []
    for (const folder of folders) {
      if (folder.parentId !== parentId) continue
      const children = branch(folder.id)
      const count = sum(children)
      if (!filtering || count) nodes.push({ kind: 'folder', key: folderKey(folder.id), folder, children, count })
    }
    for (const workspace of workspaces) {
      if (workspace.folderId !== parentId) continue
      const node = workspaceNode(workspace)
      if (node) nodes.push(node)
    }
    return nodes
  }

  const roots: NavigatorNode[] = branch(null)
  const unfiled = (byWorkspace.get(null) ?? []).filter(finding => matches(finding, finding.tags))
    .map((finding): FindingNode => ({ kind: 'finding', key: findingKey(finding.id), count: 1, finding }))
  if (unfiled.length) roots.push({ kind: 'unfiled', key: UNFILED_KEY, children: unfiled, count: unfiled.length })
  return roots
}

/** The node with `key` and its ancestors' keys, outermost first. */
export function findNode(nodes: readonly NavigatorNode[], key: string): { node: NavigatorNode; ancestors: string[] } | undefined {
  for (const node of nodes) {
    if (node.key === key) return { node, ancestors: [] }
    const found = findNode(nodeChildren(node), key)
    if (found) return { node: found.node, ancestors: [node.key, ...found.ancestors] }
  }
}

export interface VisibleRow { node: NavigatorNode; level: number; parent?: string; position: number; size: number }

/** Rows a reader can see: roots, and the children of every expanded node, in tree order. */
export function visibleRows(nodes: readonly NavigatorNode[], expanded: ReadonlySet<string>, level = 1, parent?: string): VisibleRow[] {
  return nodes.flatMap((node, index) => {
    const row: VisibleRow = { node, level, parent, position: index + 1, size: nodes.length }
    const children = nodeChildren(node)
    return expanded.has(node.key) && children.length ? [row, ...visibleRows(children, expanded, level + 1, node.key)] : [row]
  })
}
