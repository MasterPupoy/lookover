import { expect, test } from 'bun:test'
import { applyWorkspaceCommand, blankWorkspace, findingScopeLabel, folderPath, folderWorkspaces, inScope, LIVE_PANE_LIMIT, livePaneCount, projectWorkspace, replaceActiveLayout, storedState } from '../src/shared/library'
import { defaultSensitivePaths, findingsToSend, initialState, prepareExport, renderMarkdown, safeResumeUrl } from '../src/shared/logic'
import { roleColours, WORKSPACE_INFO_LIMIT, type GeneralFinding, type Workspace, type WorkspaceCommand, type WorkspaceFolder } from '../src/shared/model'
import { findingScopeSchema, stateSchema, workspaceCommandSchema } from '../src/shared/schema'
import { preset, tileIds } from '../src/shared/tiling'

const now = '2026-12-04T12:00:00.000Z'
const start = 'https://example.test/configured'
const current = 'https://example.test/reports/current'
const folders: WorkspaceFolder[] = [
  { id: 'parent', name: 'Release', parentId: null },
  { id: 'child', name: 'Approvals', parentId: 'parent' },
  { id: 'grandchild', name: 'Review', parentId: 'child' },
  { id: 'unrelated', name: 'Different', parentId: null }
]

function workspace(id: string, count: number, folderId: string | null = null): Workspace {
  const panes = Array.from({ length: count }, (_, index) => ({
    id: `${id}-${index}`, label: `Role ${index + 1}`, startUrl: start, session: `${id}-session-${index}`,
    width: 390, context: `${id} review context`
  }))
  const sessions = panes.map(pane => ({ id: pane.session, name: pane.label, colour: roleColours[0] }))
  return { ...blankWorkspace(id, id, folderId), panes, sessions, tiling: preset('columns', panes.map(pane => pane.id), panes[0]?.id ?? null) }
}

function note(index: number, workspaceId: string | null, options: Partial<GeneralFinding> = {}): GeneralFinding {
  return { kind: 'general', id: `7fb965d6-9ce0-48a0-afc6-${String(index).padStart(12, '0')}`, workspaceId,
    note: `Finding ${index}`, timestamp: now, ...options }
}

function appWith(workspaces: Workspace[], liveWorkspaceIds = [workspaces[0].id], findings: GeneralFinding[] = []) {
  return projectWorkspace({ ...storedState(initialState()), workspaces, folders, findings, activeWorkspaceId: workspaces[0].id }, liveWorkspaceIds)
}

function effects(urls: Record<string, string> = {}) {
  let id = 0
  return { id: () => `new-${++id}`, now, currentUrl: (paneId: string) => urls[paneId] }
}

test('nested scope uses all descendant workspaces and never includes Unfiled notes', () => {
  const saved = [workspace('root', 1), workspace('first', 1, 'parent'), workspace('second', 1, 'grandchild'), workspace('outside', 1, 'unrelated')]
  const sent = note(1, 'first', { exportedAt: now })
  const archived = note(2, 'second', { archivedAt: now })
  const active = note(3, 'second', { paneId: saved[2].panes[0].id })
  const unrelated = note(4, 'outside')
  const unfiled = note(5, null, { archivedAt: now })
  const state = appWith(saved, ['root'], [sent, archived, active, unrelated, unfiled])
  const folder = { kind: 'folder', id: 'parent' } as const
  expect(folderPath(state.folders, 'grandchild')).toBe('Release / Approvals / Review')
  expect(folderWorkspaces(state, 'parent').map(item => item.id)).toEqual(['first', 'second'])
  expect(inScope(state, { kind: 'workspace', id: 'second' })).toEqual([archived, active])
  expect(inScope(state, { kind: 'unfiled' })).toEqual([unfiled])
  expect(inScope(state, { kind: 'all' })).toEqual(state.findings)
  const scoped = inScope(state, folder)
  expect(scoped).toEqual([sent, archived, active])
  expect(findingsToSend(scoped)).toEqual([active])
  expect(findingsToSend(scoped, [archived.id, sent.id])).toEqual([archived, sent])
  expect(() => findingsToSend(scoped, [active.id, unrelated.id])).toThrow('no longer exists')
  expect(findingsToSend(inScope(state, { kind: 'unfiled' }), [unfiled.id])).toEqual([unfiled])
  const prepared = prepareExport([active], saved, initialState().tagRegistry)
  expect(prepared.panes[0].context).toBe('second review context')
  const label = findingScopeLabel(state, { kind: 'workspace', id: 'second' })
  expect(label).toBe('Release / Approvals / Review / second')
  expect(renderMarkdown(prepared.findings, now, undefined, prepared.panes, label)).toContain(`Scope: ${label}`)
})

test('switching keeps pane identities live, and only explicit sleep captures a wake URL', () => {
  const a = workspace('a', 1)
  const b = workspace('b', 1)
  const fx = effects({ 'a-0': current })
  const initial = appWith([a, b])
  const opened = applyWorkspaceCommand(initial, { kind: 'open', id: 'b' }, fx)
  expect(opened.liveWorkspaceIds).toEqual(['a', 'b'])
  expect(opened.workspaces[0]).toBe(a)
  expect(opened.workspaces[1].lastOpenedAt).toBe(now)
  expect(opened.panes).toBe(b.panes)
  expect(a.panes[0]).not.toHaveProperty('wakeUrl')
  expect(() => applyWorkspaceCommand(opened, { kind: 'sleep', id: 'b' }, fx)).toThrow('Switch away')
  const slept = applyWorkspaceCommand(opened, { kind: 'sleep', id: 'a' }, fx)
  expect(slept.liveWorkspaceIds).toEqual(['b'])
  expect(slept.workspaces[0].panes[0]).toMatchObject({ id: 'a-0', session: 'a-session-0', startUrl: start, wakeUrl: current })
  const awake = applyWorkspaceCommand(slept, { kind: 'open', id: 'a' }, fx)
  expect(awake.panes[0].wakeUrl).toBe(current)
  expect(awake.liveWorkspaceIds).toEqual(['b', 'a'])
  const disk = storedState(awake)
  expect(Object.keys(disk)).not.toContain('panes')
  expect(Object.keys(disk)).not.toContain('tiling')
  expect(Object.keys(disk)).not.toContain('liveWorkspaceIds')
  expect(stateSchema.parse(disk).liveWorkspaceIds).toEqual(['a'])
})

test('the global budget blocks additions and switches, and permits atomic open plus sleep', () => {
  const a = workspace('a', 12)
  const b = workspace('b', 4)
  const c = workspace('c', 2)
  const fx = effects({ 'a-0': current })
  const state = appWith([a, b, c], ['a', 'b'])
  expect(livePaneCount(state.workspaces, state.liveWorkspaceIds)).toBe(LIVE_PANE_LIMIT)
  expect(() => replaceActiveLayout(state, [...a.panes, c.panes[0]], a.tiling)).toThrow('16-pane')
  expect(() => applyWorkspaceCommand(state, { kind: 'open', id: 'c' }, fx)).toThrow('16-pane')
  expect(() => applyWorkspaceCommand(state, { kind: 'create', name: 'Copy', folderId: null, fromCurrent: true }, fx)).toThrow('16-pane')
  expect(state.liveWorkspaceIds).toEqual(['a', 'b'])
  const next = applyWorkspaceCommand(state, { kind: 'open', id: 'c', sleepIds: ['a'] }, fx)
  expect(next.activeWorkspaceId).toBe('c')
  expect(next.liveWorkspaceIds).toEqual(['b', 'c'])
  expect(next.workspaces[0].panes[0].wakeUrl).toBe(current)
  const blank = applyWorkspaceCommand(state, { kind: 'create', name: 'Blank', folderId: null }, fx)
  expect(blank.panes).toEqual([])
  expect(blank.liveWorkspaceIds).toEqual(['a', 'b', blank.activeWorkspaceId])
})

test('duplicating a folder remaps its tree, link and pane IDs without waking or importing notes', () => {
  const a = workspace('a', 2, 'grandchild')
  a.links = [{ id: 'source-link', label: 'Review', url: start }]
  a.info = 'Project directory: ~/code/example-shop\nhttps://app.example.test/'
  a.tiling.maximised = a.tiling.current
  const saved = appWith([a, workspace('b', 1, 'unrelated')], ['a'], [note(1, 'a')])
  const duplicate = applyWorkspaceCommand(saved, { kind: 'duplicateFolder', id: 'parent', name: 'Next release' }, effects({ 'a-0': current }))
  const copiedRoot = duplicate.folders.find(folder => folder.name === 'Next release')!
  const copies = folderWorkspaces(duplicate, copiedRoot.id)
  expect(copies).toHaveLength(1)
  const [cloned] = copies
  expect(cloned.id).not.toBe(a.id)
  expect(cloned.info).toBe(a.info)
  expect(cloned.lastOpenedAt).toBeNull()
  expect(folderPath(duplicate.folders, cloned.folderId)).toBe('Next release / Approvals / Review')
  expect(cloned.panes[0]).toMatchObject({ session: a.panes[0].session, startUrl: start, wakeUrl: current })
  expect(cloned.panes[0].id).not.toBe(a.panes[0].id)
  expect(cloned.tiling.current).toBe(cloned.panes[0].id)
  expect(cloned.tiling.maximised).toBe(cloned.panes[0].id)
  expect(tileIds(cloned.tiling.root)).toEqual(cloned.panes.map(pane => pane.id))
  expect(cloned.links[0]).toMatchObject({ label: 'Review', url: start })
  expect(cloned.links[0].id).not.toBe(a.links[0].id)
  expect(duplicate.findings).toBe(saved.findings)
  expect(duplicate.liveWorkspaceIds).toEqual(['a'])
  const single = applyWorkspaceCommand(saved, { kind: 'duplicate', id: 'a', name: 'Single copy' }, effects())
  expect(single.workspaces.at(-1)).toMatchObject({ folderId: 'grandchild', name: 'Single copy', info: a.info })
  expect(single.liveWorkspaceIds).toEqual(['a'])
})

test('create from current copies setup and can move unsent findings without reusing pane IDs', () => {
  const a = workspace('a', 1)
  a.panes[0].wakeUrl = 'https://example.test/old-wake'
  const attached = { paneId: 'a-0', paneSnapshot: { id: 'a-0', label: 'Role 1', context: 'Original', sessionName: 'Role 1' } }
  const workspaceNotes = [note(1, 'a', attached), note(2, 'a', { archivedAt: now }), note(3, 'a', { ...attached, sentAt: now })]
  const original = appWith([a], ['a'], workspaceNotes)
  const fx = effects({ 'a-0': current })
  const command = { kind: 'create', name: 'New review', folderId: 'child', fromCurrent: true } as const
  const noCurrent = applyWorkspaceCommand(original, command, effects({ 'a-0': current }))
  expect(noCurrent.panes[0].startUrl).toBe(start)
  expect(noCurrent.panes[0]).not.toHaveProperty('wakeUrl')
  expect(noCurrent.findings).toBe(workspaceNotes)
  const next = applyWorkspaceCommand(original, { ...command, useCurrentUrls: true, includeUnsent: true }, fx)
  const copied = next.workspaces.find(item => item.id === next.activeWorkspaceId)!
  expect(copied).toMatchObject({ name: 'New review', folderId: 'child' })
  expect(copied.panes[0]).toMatchObject({ startUrl: current, session: 'a-session-0' })
  expect(copied.links[0]).toMatchObject({ label: 'Role 1', url: current })
  expect(copied.panes[0].id).not.toBe('a-0')
  expect(next.findings[0]).toMatchObject({ id: workspaceNotes[0].id, workspaceId: copied.id, paneId: copied.panes[0].id,
    paneSnapshot: { ...attached.paneSnapshot, id: copied.panes[0].id } })
  expect(next.findings[1]).toBe(workspaceNotes[1])
  expect(next.findings[2]).toBe(workspaceNotes[2])
  expect(next.workspaces[0]).toBe(a)
  expect(next.liveWorkspaceIds).toEqual(['a', copied.id])
  expect(stateSchema.parse(storedState(next)).findings).toEqual(next.findings)
})

test('session removal refuses sleeping panes and protects Chromium paths shared by legacy case variants', () => {
  const a = workspace('a', 1)
  const id = a.sessions[0].id
  const other = workspace('b', 0)
  other.sessions = [{ ...a.sessions[0], id: id.toUpperCase() }]
  const state = appWith([other, a])
  const remove = { kind: 'removeSession', workspaceId: a.id, id, clearData: false } as const
  expect(() => applyWorkspaceCommand(state, remove, effects())).toThrow('Remove all panes')
  const unused = { ...a, panes: [], tiling: preset('columns', [], null), links: [{ id: 'bookmark', url: start, label: 'Bookmark', session: id }] }
  const withoutPane = appWith([other, unused])
  expect(() => applyWorkspaceCommand(withoutPane, { ...remove, clearData: true }, effects())).toThrow('Session sharing changed')
  const removed = applyWorkspaceCommand(withoutPane, remove, effects())
  expect(removed.workspaces[0].sessions).toEqual(other.sessions)
  expect(removed.workspaces[1].sessions).toEqual([])
  expect(removed.workspaces[1].links).toEqual([{ id: 'bookmark', url: start, label: 'Bookmark' }])
})

test('manages folders and links, and keeps or deletes workspace notes without affecting other notes', () => {
  const a = workspace('a', 1)
  const b = workspace('b', 1)
  const record = note(1, 'a', { paneId: 'a-0', exportedAt: now, archivedAt: now })
  const other = note(2, 'b')
  const state = appWith([a, b], ['a', 'b'], [record, other])
  const change = effects()
  const commands: WorkspaceCommand[] = [
    { kind: 'folder', name: 'New folder', parentId: 'child' }, { kind: 'rename', id: 'a', name: 'Changed' },
    { kind: 'move', id: 'a', folderId: 'new-1' }, { kind: 'saveLink', label: 'Page', url: current }
  ]
  const updated = commands.reduce((result, command) => applyWorkspaceCommand(result, command, change), state)
  expect(findingScopeLabel(updated, { kind: 'workspace', id: 'a' })).toBe('Release / Approvals / New folder / Changed')
  const removedLink = applyWorkspaceCommand(updated, { kind: 'deleteLink', id: 'new-2' }, change)
  expect(removedLink.workspaces[0].links).toEqual([])
  const kept = applyWorkspaceCommand(removedLink, { kind: 'delete', id: 'a', keepNotes: true }, change)
  expect(kept.activeWorkspaceId).toBe('b')
  expect(kept.liveWorkspaceIds).toEqual(['b'])
  expect(inScope(kept, { kind: 'unfiled' })).toEqual([{ ...record, workspaceId: null }])
  expect(stateSchema.parse(storedState(kept)).findings[0]).toMatchObject({ workspaceId: null, archivedAt: now, exportedAt: now })
  const deleted = applyWorkspaceCommand(removedLink, { kind: 'delete', id: 'a', keepNotes: false }, change)
  expect(deleted.findings).toEqual([other])
  const last = applyWorkspaceCommand(deleted, { kind: 'delete', id: 'b', keepNotes: false }, change)
  expect(last.workspaces).toHaveLength(1)
  expect(last.liveWorkspaceIds).toEqual([last.activeWorkspaceId])
  expect(last.panes).toEqual([])
})

test('cold load sanitizes observed wake URLs without changing the configured start', () => {
  const a = workspace('a', 2)
  a.panes[0].wakeUrl = `${current}?token=SECRET#SECRET`
  a.panes[1].wakeUrl = 'https://example.test/login?token=SECRET'
  const observed = storedState(appWith([a]))
  const restored = stateSchema.parse(observed)
  expect(restored.panes[0]).toMatchObject({ startUrl: start, wakeUrl: current })
  expect(restored.panes[1]).toMatchObject({ startUrl: start })
  expect(restored.panes[1]).not.toHaveProperty('wakeUrl')
  expect(JSON.stringify(storedState(restored))).not.toContain('SECRET')
  for (const url of ['https://example.test/login/reset', 'https://user:password@example.test/', 'file:///foo'])
    expect(safeResumeUrl(url, defaultSensitivePaths)).toBeUndefined()
  expect(safeResumeUrl(`${current}?token=SECRET#SECRET`, defaultSensitivePaths)).toBe(current)
})

test('validates nested workspace graph references, uniqueness and folder ancestry', () => {
  const a = workspace('a', 1, 'child')
  const b = workspace('b', 1)
  const disk = storedState(appWith([a, b]))
  expect(stateSchema.parse(disk).panes).toEqual(a.panes)
  const corrupt = [
    { ...disk, activeWorkspaceId: 'missing' },
    { ...disk, workspaces: [a, a] },
    { ...disk, workspaces: [{ ...a, folderId: 'missing' }, b] },
    { ...disk, workspaces: [a, { ...b, panes: a.panes, tiling: a.tiling }] },
    { ...disk, workspaces: [{ ...a, tiling: b.tiling }, b] },
    { ...disk, folders: [...folders, folders[0]] },
    { ...disk, folders: [{ ...folders[0], parentId: 'grandchild' }, ...folders.slice(1)] },
    { ...disk, folders: [...folders, { id: 'orphan', name: 'Orphan', parentId: 'missing' }] },
    { ...disk, findings: [note(1, 'missing')] },
    { ...disk, findings: [note(1, 'b', { paneId: 'a-0' })] },
    { ...disk, findings: [{ ...note(1, 'a'), workspaceId: undefined }] }
  ]
  for (const input of corrupt) expect(stateSchema.safeParse(input).success).toBe(false)
  const removed = note(1, 'a', { paneId: 'removed', role: 'Viewer' })
  expect(stateSchema.parse({ ...disk, findings: [removed] }).findings[0]).toMatchObject({
    paneSnapshot: { id: 'removed', label: 'Viewer', context: '' }
  })
  expect(findingScopeSchema.safeParse({ kind: 'folder' }).success).toBe(false)
  expect(workspaceCommandSchema.safeParse({ kind: 'open', id: 'a', sleepIds: ['b', 'b'] }).success).toBe(false)
  expect(workspaceCommandSchema.safeParse({ kind: 'saveLink', label: 'Unsafe', url: 'file:///foo' }).success).toBe(false)
})

test('workspace info migrates empty, validates length and type, and round-trips as plain text', () => {
  const { workspaces: _workspaces, folders: _folders, activeWorkspaceId: _active, ...flat } = initialState()
  expect(stateSchema.parse(flat).workspaces[0].info).toBe('')
  const state = appWith([workspace('a', 0), { ...workspace('b', 1), info: undefined }])
  const disk = storedState(state)
  expect(stateSchema.parse(JSON.parse(JSON.stringify(disk))).workspaces.map(item => item.info)).toEqual(['', ''])
  const info = '  ~/code/example-shop\n<b>plain text</b>\n~~~~\nhttps://app.example.test/\n'
  const command = { kind: 'setInfo', id: 'b', info } as const
  const updated = applyWorkspaceCommand(state, workspaceCommandSchema.parse(command), effects())
  expect(updated.workspaces[0]).toBe(state.workspaces[0])
  expect(updated.activeWorkspaceId).toBe('a')
  expect(stateSchema.parse(storedState(updated)).workspaces[1].info).toBe(info)
  expect(workspaceCommandSchema.parse({ ...command, info: 'x'.repeat(WORKSPACE_INFO_LIMIT) })).toMatchObject({ kind: 'setInfo' })
  expect(workspaceCommandSchema.parse({ ...command, info: ' \t\n' })).toMatchObject({ info: '' })
  for (const invalid of [null, 10, {}, 'x'.repeat(WORKSPACE_INFO_LIMIT + 1)]) {
    expect(workspaceCommandSchema.safeParse({ ...command, info: invalid }).success).toBe(false)
    expect(stateSchema.safeParse({ ...disk, workspaces: [{ ...disk.workspaces[0], info: invalid }] }).success).toBe(false)
  }
  const markdown = renderMarkdown([], now, undefined, [], undefined, [{ id: 'b', name: 'Example shop', info }])
  expect(markdown).toContain(`## Workspace info\n\n~~~~~text\nExample shop\n\n${info}\n~~~~~\n\n## Findings`)
})
