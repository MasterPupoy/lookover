import { findingStage } from './agent-findings'
import type { AppState, Finding, FindingScope, Pane, Workspace, WorkspaceCommand, WorkspaceFolder } from './model'
import { emptyTiling, type Tile, type Tiling } from './tiling'

export const LIVE_PANE_LIMIT = 16
export const DEFAULT_WORKSPACE_ID = 'my-workspace'

export function blankWorkspace(id: string, name = 'My workspace', folderId: string | null = null): Workspace {
  return { id, name, folderId, panes: [], sessions: [], tiling: emptyTiling(), lastOpenedAt: null, links: [], info: '' }
}

export function folderPath(folders: WorkspaceFolder[], folderId: string | null): string {
  const names: string[] = []
  while (folderId !== null) {
    const folder = folders.find(item => item.id === folderId)
    if (!folder) break
    names.push(folder.name)
    folderId = folder.parentId
  }
  return names.reverse().join(' / ')
}

export function folderDescendantIds(folders: WorkspaceFolder[], root: string): Set<string> {
  const children = new Map<string, string[]>()
  for (const folder of folders) {
    if (folder.parentId === null) continue
    const list = children.get(folder.parentId)
    if (list) list.push(folder.id)
    else children.set(folder.parentId, [folder.id])
  }
  // Set iteration visits appended IDs in parent-before-child order.
  const ids = new Set([root])
  for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child)
  return ids
}

export function folderWorkspaces(state: Pick<AppState, 'folders' | 'workspaces'>, folderId: string): Workspace[] {
  const ids = folderDescendantIds(state.folders, folderId)
  return state.workspaces.filter(workspace => workspace.folderId !== null && ids.has(workspace.folderId))
}

export function inScope(state: Pick<AppState, 'findings' | 'folders' | 'workspaces'>, scope: FindingScope): Finding[] {
  switch (scope.kind) {
    case 'all': return state.findings
    case 'unfiled': return state.findings.filter(finding => finding.workspaceId === null)
    case 'workspace': return state.findings.filter(finding => finding.workspaceId === scope.id)
    case 'folder': {
      const ids = new Set(folderWorkspaces(state, scope.id).map(workspace => workspace.id))
      return state.findings.filter(finding => finding.workspaceId !== null && ids.has(finding.workspaceId))
    }
  }
}

export function findingScopeLabel(state: AppState, scope: FindingScope): string {
  switch (scope.kind) {
    case 'all': return 'All workspaces'
    case 'unfiled': return 'Unfiled notes'
    case 'folder': return folderPath(state.folders, requireFolder(state, scope.id)!.id)
    case 'workspace': {
      const workspace = requireWorkspace(state, scope.id)
      const parent = folderPath(state.folders, workspace.folderId)
      return parent ? `${parent} / ${workspace.name}` : workspace.name
    }
  }
}

type StoredState = Omit<AppState, 'panes' | 'tiling' | 'liveWorkspaceIds'>

export function storedState({ panes: _panes, tiling: _tiling, liveWorkspaceIds: _live, ...state }: AppState): StoredState {
  return state
}

export function projectWorkspace(state: StoredState, liveWorkspaceIds: string[]): AppState {
  const active = requireWorkspace(state, state.activeWorkspaceId)
  return { ...state, panes: active.panes, tiling: active.tiling, liveWorkspaceIds }
}

export function livePaneCount(workspaces: Workspace[], liveWorkspaceIds: string[]): number {
  return workspaces.reduce((count, item) => count + (liveWorkspaceIds.includes(item.id) ? item.panes.length : 0), 0)
}

export function requirePaneBudget(count: number): void {
  if (count > LIVE_PANE_LIMIT) throw new Error(`The ${LIVE_PANE_LIMIT}-pane limit is reached. Put a workspace to sleep or remove a pane to make room.`)
}

export function replaceActiveLayout(state: AppState, panes: Pane[], tiling: Tiling): AppState {
  requirePaneBudget(livePaneCount(state.workspaces, state.liveWorkspaceIds) - state.panes.length + panes.length)
  const workspaces = state.workspaces.map(item => item.id === state.activeWorkspaceId ? { ...item, panes, tiling } : item)
  return { ...state, workspaces, panes, tiling }
}

export function sessionDataShared(state: AppState, workspaceId: string, sessionId: string): boolean {
  // Electron lowercases the storage path even for legacy mixed-case partition IDs.
  const key = sessionId.toLowerCase()
  return state.workspaces.some(item => item.sessions.some(session =>
    (item.id !== workspaceId || session.id !== sessionId) && session.id.toLowerCase() === key))
}

function requireWorkspace(state: Pick<AppState, 'workspaces'>, id: string): Workspace {
  const item = state.workspaces.find(workspace => workspace.id === id)
  if (!item) throw new Error('Workspace no longer exists.')
  return item
}

function requireFolder(state: Pick<AppState, 'folders'>, id: string | null): WorkspaceFolder | null {
  if (id === null) return null
  const item = state.folders.find(folder => folder.id === id)
  if (!item) throw new Error('Folder no longer exists.')
  return item
}

export function mapLayout(tiling: Tiling, ids: ReadonlyMap<string, string>): Tiling {
  const mapTile = (tile: Tile): Tile => 'paneId' in tile ? { paneId: ids.get(tile.paneId)! }
    : { ...tile, first: mapTile(tile.first), second: mapTile(tile.second) }
  return {
    root: tiling.root ? mapTile(tiling.root) : null,
    current: tiling.current === null ? null : ids.get(tiling.current)!,
    maximised: tiling.maximised === null ? null : ids.get(tiling.maximised)!
  }
}

interface WorkspaceEffects {
  id(): string
  now: string
  /** A validated, non-sensitive observed URL, or undefined. */
  currentUrl(paneId: string): string | undefined
}

export function applyWorkspaceCommand(state: AppState, command: WorkspaceCommand, effects: WorkspaceEffects): AppState {
  let { workspaces, folders, findings, activeWorkspaceId, liveWorkspaceIds } = state
  const current = requireWorkspace(state, activeWorkspaceId)
  const update = (id: string, changes: Partial<Workspace>): void => {
    workspaces = workspaces.map(item => item.id === id ? { ...item, ...changes } : item)
  }
  const sleep = (ids: Set<string>): void => {
    if (!ids.size) return
    workspaces = workspaces.map(item => ids.has(item.id) ? { ...item, panes: item.panes.map(pane => {
      const wakeUrl = effects.currentUrl(pane.id)
      return wakeUrl ? { ...pane, wakeUrl } : pane
    }) } : item)
    liveWorkspaceIds = liveWorkspaceIds.filter(id => !ids.has(id))
  }
  const copy = (source: Workspace, name: string, folderId = source.folderId, useCurrentUrls?: boolean) => {
    const id = effects.id()
    const panesById = new Map<string, string>()
    const links = source.links.map(link => ({ ...link, id: effects.id() }))
    const panes = source.panes.map(pane => {
      const id = effects.id()
      panesById.set(pane.id, id)
      const observed = useCurrentUrls === false ? undefined : effects.currentUrl(pane.id)
      const result = { ...pane, id }
      if (useCurrentUrls !== undefined) delete result.wakeUrl
      if (useCurrentUrls && observed) {
        // These are explicitly requested Start URLs, not a wake snapshot.
        result.startUrl = observed
        if (!links.some(link => link.url === observed)) links.push({ id: effects.id(), label: pane.label, url: observed })
      } else if (observed) result.wakeUrl = observed
      return result
    })
    const workspace: Workspace = {
      id, name, folderId, panes, sessions: source.sessions, tiling: mapLayout(source.tiling, panesById), lastOpenedAt: null, links, info: source.info ?? '',
      ...(source.tags ? { tags: source.tags } : {})
    }
    return { workspace, panesById }
  }
  switch (command.kind) {
    case 'open': {
      const target = requireWorkspace(state, command.id)
      const alreadyLive = liveWorkspaceIds.includes(target.id)
      const sleeping = new Set(command.sleepIds)
      if (sleeping.has(target.id) || [...sleeping].some(id => !liveWorkspaceIds.includes(id)))
        throw new Error('Choose only running workspaces other than the workspace you are opening.')
      if (target.id === current.id && !sleeping.size) return state
      const count = livePaneCount(workspaces, liveWorkspaceIds) + (alreadyLive ? 0 : target.panes.length)
      if (sleeping.has(current.id) && count <= LIVE_PANE_LIMIT)
        throw new Error('Switch away from the current workspace before sleeping it.')
      const retained = liveWorkspaceIds.filter(id => !sleeping.has(id))
      requirePaneBudget(livePaneCount(workspaces, retained) + (alreadyLive ? 0 : target.panes.length))
      sleep(sleeping)
      activeWorkspaceId = target.id
      if (!alreadyLive) liveWorkspaceIds = [...liveWorkspaceIds, target.id]
      update(target.id, { lastOpenedAt: effects.now })
      break
    }
    case 'create': {
      requireFolder(state, command.folderId)
      const fromCurrent = !!command.fromCurrent
      requirePaneBudget(livePaneCount(workspaces, liveWorkspaceIds) + (fromCurrent ? current.panes.length : 0))
      let item: Workspace
      if (fromCurrent) {
        const { workspace, panesById } = copy(current, command.name, command.folderId, !!command.useCurrentUrls)
        item = workspace
        if (command.includeUnsent) findings = findings.map(finding => {
          if (finding.workspaceId !== current.id || findingStage(finding) !== 'unsent' || finding.archivedAt) return finding
          const paneId = finding.paneId && panesById.get(finding.paneId)
          const moved = { ...finding, workspaceId: item.id }
          return paneId ? { ...moved, paneId, ...(finding.paneSnapshot ? { paneSnapshot: { ...finding.paneSnapshot, id: paneId } } : {}) } : moved
        })
      } else item = blankWorkspace(effects.id(), command.name, command.folderId)
      workspaces = [...workspaces, { ...item, lastOpenedAt: effects.now }]
      activeWorkspaceId = item.id
      liveWorkspaceIds = [...liveWorkspaceIds, item.id]
      break
    }
    case 'rename':
      requireWorkspace(state, command.id)
      update(command.id, { name: command.name })
      break
    case 'setInfo':
      if (requireWorkspace(state, command.id).info === command.info) return state
      update(command.id, { info: command.info })
      break
    case 'duplicate':
      workspaces = [...workspaces, copy(requireWorkspace(state, command.id), command.name).workspace]
      break
    case 'move':
      requireWorkspace(state, command.id)
      requireFolder(state, command.folderId)
      update(command.id, { folderId: command.folderId })
      break
    case 'folder':
      requireFolder(state, command.parentId)
      folders = [...folders, { id: effects.id(), name: command.name, parentId: command.parentId }]
      break
    case 'duplicateFolder': {
      const root = requireFolder(state, command.id)!
      const copies = new Map<string, string>()
      const byId = new Map(folders.map(folder => [folder.id, folder]))
      const cloned = [...folderDescendantIds(folders, root.id)].map(sourceId => {
        const source = byId.get(sourceId)!
        const id = effects.id()
        copies.set(sourceId, id)
        return source === root ? { ...source, id, name: command.name }
          : { ...source, id, parentId: copies.get(source.parentId!)! }
      })
      workspaces = [...workspaces, ...folderWorkspaces(state, root.id).map(source =>
        copy(source, source.name, copies.get(source.folderId!)!).workspace)]
      folders = [...folders, ...cloned]
      break
    }
    case 'sleep':
      requireWorkspace(state, command.id)
      if (command.id === activeWorkspaceId) throw new Error('Switch away from the current workspace before sleeping it.')
      if (!liveWorkspaceIds.includes(command.id)) return state
      sleep(new Set([command.id]))
      break
    case 'delete': {
      requireWorkspace(state, command.id)
      workspaces = workspaces.filter(item => item.id !== command.id)
      liveWorkspaceIds = liveWorkspaceIds.filter(id => id !== command.id)
      findings = command.keepNotes
        ? findings.map(finding => finding.workspaceId === command.id ? { ...finding, workspaceId: null } : finding)
        : findings.filter(finding => finding.workspaceId !== command.id)
      if (command.id === activeWorkspaceId) {
        const room = LIVE_PANE_LIMIT - livePaneCount(workspaces, liveWorkspaceIds)
        const recent = (a: Workspace, b: Workspace): number => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? '')
        const candidates = workspaces.filter(item => liveWorkspaceIds.includes(item.id)).sort(recent)
        const fallback = candidates[0] ?? workspaces.filter(item => item.panes.length <= room).sort(recent)[0]
        if (fallback) {
          activeWorkspaceId = fallback.id
          if (!liveWorkspaceIds.includes(fallback.id)) liveWorkspaceIds = [...liveWorkspaceIds, fallback.id]
          update(fallback.id, { lastOpenedAt: effects.now })
        } else {
          const empty = { ...blankWorkspace(effects.id()), lastOpenedAt: effects.now }
          workspaces = [...workspaces, empty]
          activeWorkspaceId = empty.id
          liveWorkspaceIds = [...liveWorkspaceIds, empty.id]
        }
      }
      break
    }
    case 'saveLink':
      update(current.id, { links: [...current.links, { id: effects.id(), label: command.label, url: command.url }] })
      break
    case 'deleteLink':
      if (!current.links.some(link => link.id === command.id)) throw new Error('Saved link no longer exists.')
      update(current.id, { links: current.links.filter(link => link.id !== command.id) })
      break
    case 'setLinkSession': {
      const owner = requireWorkspace(state, command.workspaceId)
      if (!owner.links.some(link => link.id === command.id)) throw new Error('Saved link no longer exists.')
      if (command.session && !owner.sessions.some(session => session.id === command.session))
        throw new Error('Session no longer exists in this workspace.')
      update(owner.id, { links: owner.links.map(link => {
        if (link.id !== command.id) return link
        const { session: _session, ...settings } = link
        return command.session ? { ...settings, session: command.session } : settings
      }) })
      break
    }
    case 'editSession':
    case 'removeSession': {
      const owner = requireWorkspace(state, command.workspaceId)
      const existing = owner.sessions.find(session => session.id === command.id)
      if (!existing) throw new Error('Session no longer exists in this workspace.')
      if (command.kind === 'editSession') {
        update(owner.id, { sessions: owner.sessions.map(session =>
          session === existing ? { ...session, name: command.name, colour: command.colour } : session) })
      } else {
        if (owner.panes.some(pane => pane.session === existing.id))
          throw new Error('Remove all panes using this session before removing it.')
        if (command.clearData === sessionDataShared(state, owner.id, existing.id))
          throw new Error('Session sharing changed. Review the removal warning and try again.')
        update(owner.id, {
          sessions: owner.sessions.filter(session => session !== existing),
          links: owner.links.map(link => {
            if (link.session !== existing.id) return link
            const { session: _session, ...settings } = link
            return settings
          })
        })
      }
      break
    }
  }
  return projectWorkspace({ ...state, workspaces, folders, findings, activeWorkspaceId }, liveWorkspaceIds)
}
