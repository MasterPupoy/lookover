import { z } from 'zod'
import { agentCursorSchema, findingAgentFields } from './agent-schema'
import { nextRoleColour, pageUrl, redactSensitiveFinding, safeResumeUrl } from './logic'
import { blankWorkspace, DEFAULT_WORKSPACE_ID, LIVE_PANE_LIMIT, projectWorkspace } from './library'
import { roleColours, WORKSPACE_INFO_LIMIT, type AppState, type Finding, type Pane, type WorkspaceCommand, type WorkspaceFolder } from './model'
import { migrateTiling, tileIds, type Tile, type Tiling } from './tiling'
import { defaultWorkspaceChord, validWorkspaceChord } from './workspace'

const url = z.string().max(8192).transform((value, ctx) => {
  try { return pageUrl(value) } catch {
    ctx.addIssue({ code: 'custom', message: 'Use an HTTP(S) URL without embedded credentials.' })
    return z.NEVER
  }
})
const paneId = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/)
const name = z.string().trim().min(1).max(120)
const paneSettings = z.object({
  id: paneId,
  label: z.string().max(120).transform(value => value.trim() || 'Unlabelled'),
  startUrl: url,
  wakeUrl: z.string().max(8192).optional(),
  width: z.union([z.literal('fill'), z.number().int().min(240).max(3840)]).default('fill'),
  context: z.string().max(20000).default('')
})
function paneList<T extends { id: string }>(schema: z.ZodType<T>) {
  return z.array(schema).max(LIVE_PANE_LIMIT, `The ${LIVE_PANE_LIMIT}-pane limit is reached.`)
    .refine(panes => new Set(panes.map(pane => pane.id)).size === panes.length, 'Duplicate pane IDs.')
}
const legacyPanesSchema = paneList(paneSettings.extend({
  colour: z.enum(roleColours).optional(),
  session: paneId.optional(),
  hidden: z.boolean().default(false)
}).transform(pane => ({ ...pane, session: pane.session ?? pane.id })))
export const panesSchema = paneList(paneSettings.extend({ session: paneId.nullable() }))
const sessionSchema = z.object({ id: paneId, name, colour: z.enum(roleColours) })
export const sessionNameSchema = name
export const sessionTargetSchema = z.union([
  z.strictObject({ sessionId: paneId }), z.strictObject({ newSession: name })
]).optional()

function migrateSessions(legacyPanes: z.infer<typeof legacyPanesSchema>) {
  const first = new Map<string, typeof legacyPanes[number]>()
  for (const pane of legacyPanes) if (!first.has(pane.session)) first.set(pane.session, pane)
  const used = [...first.values()].flatMap(pane => pane.colour ? [pane.colour] : [])
  const sessions = [...first.values()].map(pane => {
    const colour = pane.colour ?? nextRoleColour(used)
    if (!pane.colour) used.push(colour)
    return { id: pane.session, name: pane.label, colour }
  })
  const panes = legacyPanes.map(({ colour: _colour, hidden: _hidden, ...pane }) => pane)
  return { panes, sessions }
}
const coordinate = z.number().finite().min(-1e7).max(1e7)
export const selectionSchema = z.object({
  url, title: z.string().max(1000), selector: z.string().max(8192),
  tag: z.string().max(100), text: z.string().max(2000).optional(),
  attrs: z.object({
    id: z.string().max(2000).optional(), 'data-testid': z.string().max(2000).optional(),
    'aria-label': z.string().max(2000).optional(), name: z.string().max(2000).optional(),
    role: z.string().max(2000).optional(), href: z.string().max(2000).optional()
  }).optional(),
  bbox: z.object({ x: coordinate, y: coordinate, width: coordinate.nonnegative(), height: coordinate.nonnegative() }),
  viewport: z.object({ width: coordinate.nonnegative(), height: coordinate.nonnegative() }),
  timestamp: z.iso.datetime()
})
export const batchIdsSchema = z.array(z.uuid()).refine(ids => new Set(ids).size === ids.length, 'Duplicate finding IDs.').optional()
export const pathsSchema = z.array(z.string().max(500).transform(value => value.trim())).max(100).transform(paths => paths.filter(Boolean))
const findingBase = {
  id: z.uuid(), note: z.string().max(20000), timestamp: z.iso.datetime(),
  exportedAt: z.iso.datetime().optional(),
  archivedAt: z.iso.datetime().optional(),
  ...findingAgentFields,
  paneSnapshot: z.object({ id: paneId, label: z.string().max(120), context: z.string().max(20000), sessionName: name.optional() }).optional()
}
const legacyElementFinding = selectionSchema.extend({
  ...findingBase, kind: z.literal('element').default('element'),
  paneId, role: z.string().max(120),
  screenshot: z.string().regex(/^(?:[a-f0-9-]{36}\.png|skipped: sensitive path)$/),
})
const legacyGeneralFinding = z.object({
  ...findingBase, kind: z.literal('general'), paneId: paneId.optional(), role: z.string().max(120).optional()
}).strict()
const elementFindingSchema = legacyElementFinding.extend({ workspaceId: paneId.nullable() })
const generalFindingSchema = legacyGeneralFinding.extend({ workspaceId: paneId.nullable() })
export const chromeSchema = z.object({
  sidebarHidden: z.boolean().default(false),
  topBarHidden: z.boolean().default(false),
  toolbarsHidden: z.boolean().default(false),
  zen: z.boolean().default(false),
  keyboardShortcuts: z.boolean().default(false),
  workspaceShortcuts: z.boolean().default(false),
  pickByLetter: z.boolean().default(false),
  workspaceChord: z.string().refine(validWorkspaceChord, 'This shortcut is reserved or unsupported.').default(defaultWorkspaceChord)
})
const tileLeaf = z.object({ paneId })
function tileSchema(depth: number): z.ZodType<Tile> {
  if (!depth) return tileLeaf
  const child = z.lazy(() => tileSchema(depth - 1))
  return z.union([tileLeaf, z.object({
    axis: z.enum(['x', 'y']), ratio: z.number().gt(0).lt(1), first: child, second: child
  })])
}
const tilingSchema = z.object({
  root: tileSchema(LIVE_PANE_LIMIT - 1).nullable(), current: paneId.nullable(), maximised: paneId.nullable()
})

function validTiling(tiling: Tiling, panes: { id: string }[]): boolean {
  const ids = tileIds(tiling.root)
  return ids.length <= LIVE_PANE_LIMIT && new Set(ids).size === ids.length &&
    ids.every(id => panes.some(pane => pane.id === id)) &&
    (ids.length ? tiling.current !== null && ids.includes(tiling.current) : tiling.current === null) &&
    (tiling.maximised === null || tiling.maximised === tiling.current)
}

export function parseTiling(value: unknown, panes: { id: string }[]): Tiling {
  const tiling = tilingSchema.parse(value)
  if (!validTiling(tiling, panes)) throw new Error('Invalid pane layout.')
  return tiling
}

export const workspaceSizeSchema = z.number().int().min(0).max(65535)
const linkSchema = z.object({ id: paneId, label: name, url, session: paneId.optional() })
const folderSchema = z.object({ id: paneId, name, parentId: paneId.nullable() })
const workspaceInfo = z.string().max(WORKSPACE_INFO_LIMIT).transform(info => info.trim() ? info : '')
const workspaceSettings = z.object({
  id: paneId, name, folderId: paneId.nullable(), tiling: tilingSchema,
  lastOpenedAt: z.iso.datetime().nullable(), links: z.array(linkSchema), info: workspaceInfo.default('')
})
const savedWorkspaceSchema = z.union([
  workspaceSettings.extend({ panes: paneList(paneSettings.extend({ session: paneId })), sessions: z.array(sessionSchema) }),
  workspaceSettings.extend({ panes: legacyPanesSchema, sessions: z.never().optional() })
    .transform(({ panes, sessions: _sessions, ...item }) => ({ ...item, ...migrateSessions(panes) }))
]).refine(item => validTiling(item.tiling, item.panes), 'Invalid pane layout.')
  .refine(item => {
    const sessions = new Set(item.sessions.map(session => session.id))
    return sessions.size === item.sessions.length && item.panes.every(pane => sessions.has(pane.session)) &&
      item.links.every(link => !link.session || sessions.has(link.session))
  }, 'Invalid workspace session references.')

export const findingScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('workspace'), id: paneId }),
  z.strictObject({ kind: z.literal('folder'), id: paneId }),
  z.strictObject({ kind: z.literal('all') }),
  z.strictObject({ kind: z.literal('unfiled') })
]).optional()

export const workspaceCommandSchema: z.ZodType<WorkspaceCommand> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), id: paneId, sleepIds: z.array(paneId).refine(ids => new Set(ids).size === ids.length, 'Duplicate workspace IDs.').optional() }),
  z.strictObject({ kind: z.literal('create'), name, folderId: paneId.nullable(), fromCurrent: z.boolean().optional(),
    includeUnsent: z.boolean().optional(), useCurrentUrls: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('rename'), id: paneId, name }),
  z.strictObject({ kind: z.literal('setInfo'), id: paneId, info: workspaceInfo }),
  z.strictObject({ kind: z.literal('duplicate'), id: paneId, name }),
  z.strictObject({ kind: z.literal('move'), id: paneId, folderId: paneId.nullable() }),
  z.strictObject({ kind: z.literal('folder'), name, parentId: paneId.nullable() }),
  z.strictObject({ kind: z.literal('duplicateFolder'), id: paneId, name }),
  z.strictObject({ kind: z.literal('sleep'), id: paneId }),
  z.strictObject({ kind: z.literal('delete'), id: paneId, keepNotes: z.boolean() }),
  z.strictObject({ kind: z.literal('saveLink'), label: name, url }),
  z.strictObject({ kind: z.literal('deleteLink'), id: paneId }),
  z.strictObject({ kind: z.literal('setLinkSession'), workspaceId: paneId, id: paneId, session: paneId.nullable() }),
  z.strictObject({ kind: z.literal('editSession'), workspaceId: paneId, id: paneId, name, colour: z.enum(roleColours) }),
  z.strictObject({ kind: z.literal('removeSession'), workspaceId: paneId, id: paneId, clearData: z.boolean() })
])

const globalSchema = z.object({
  revision: z.number().int().nonnegative().default(0), sensitivePaths: pathsSchema,
  lastExport: z.string().nullable(), chrome: chromeSchema.prefault({})
})

function finishState(state: Omit<AppState, 'panes' | 'tiling' | 'liveWorkspaceIds'>): AppState {
  const panes = new Map<string, { pane: Pane; sessionName?: string }>()
  const workspaces = state.workspaces.map(item => ({
    ...item,
    panes: item.panes.map(pane => {
      const { wakeUrl, ...settings } = pane
      const safe = wakeUrl && safeResumeUrl(wakeUrl, state.sensitivePaths)
      const result = safe ? { ...settings, wakeUrl: safe } : settings
      panes.set(result.id, { pane: result, sessionName: item.sessions.find(session => session.id === pane.session)?.name })
      return result
    })
  }))
  const findings = state.findings.map(original => {
    const migrated = original.exportedAt && !original.sentAt ? { ...original, sentAt: original.exportedAt } : original
    const finding = migrated.kind === 'element' ? redactSensitiveFinding(migrated) : migrated
    if (!finding.paneId) return finding
    const current = panes.get(finding.paneId)
    if (finding.paneSnapshot?.sessionName || (!current && finding.paneSnapshot)) return finding
    const snapshot = finding.paneSnapshot ?? {
      id: finding.paneId, label: current?.pane.label ?? finding.role ?? 'Removed pane', context: current?.pane.context ?? ''
    }
    return { ...finding, paneSnapshot: { ...snapshot, ...(current?.sessionName ? { sessionName: current.sessionName } : {}) } }
  })
  return projectWorkspace({ ...state, workspaces, findings }, [state.activeWorkspaceId])
}

function validFolders(folders: WorkspaceFolder[]): boolean {
  const parents = new Map(folders.map(folder => [folder.id, folder.parentId]))
  if (parents.size !== folders.length) return false
  const resolved = new Set<string>()
  for (const { id } of folders) {
    const ancestors = new Set<string>()
    let current: string | null = id
    while (current !== null && !resolved.has(current)) {
      if (ancestors.has(current) || !parents.has(current)) return false
      ancestors.add(current)
      current = parents.get(current)!
    }
    for (const ancestor of ancestors) resolved.add(ancestor)
  }
  return true
}

const nestedStateSchema = globalSchema.extend({
  workspaces: z.array(savedWorkspaceSchema).min(1), folders: z.array(folderSchema),
  findings: z.array(z.union([elementFindingSchema, generalFindingSchema])),
  activeWorkspaceId: paneId,
  activityCursor: agentCursorSchema.optional(), agentSeen: agentCursorSchema.optional()
}).superRefine((state, ctx) => {
  const workspaceIds = new Set(state.workspaces.map(item => item.id))
  const folders = new Set(state.folders.map(item => item.id))
  const paneOwners = new Map<string, string>()
  const linkIds = new Set<string>()
  const findingIds = new Set<string>()
  const sequences = new Set<number>()
  const invalid = (message: string): void => ctx.addIssue({ code: 'custom', message })
  if (workspaceIds.size !== state.workspaces.length || !workspaceIds.has(state.activeWorkspaceId))
    invalid('Invalid workspace IDs or active workspace.')
  if (!validFolders(state.folders)) invalid('Invalid folder IDs or ancestry.')
  for (const item of state.workspaces) {
    if (item.folderId !== null && !folders.has(item.folderId)) invalid('Workspace refers to a missing folder.')
    for (const pane of item.panes) {
      if (paneOwners.has(pane.id)) invalid('Duplicate pane IDs across workspaces.')
      paneOwners.set(pane.id, item.id)
    }
    for (const link of item.links) {
      if (linkIds.has(link.id)) invalid('Duplicate saved link IDs.')
      linkIds.add(link.id)
    }
  }
  for (const finding of state.findings) {
    if (findingIds.has(finding.id)) invalid('Duplicate finding IDs.')
    findingIds.add(finding.id)
    if (finding.workspaceId !== null && !workspaceIds.has(finding.workspaceId)) invalid('Finding refers to a missing workspace.')
    const paneOwner = finding.paneId ? paneOwners.get(finding.paneId) : undefined
    // Removed panes are valid; their capture snapshot stays with the finding.
    if (paneOwner && paneOwner !== finding.workspaceId) invalid('Finding refers to a pane in a different workspace.')
    if (finding.paneSnapshot && finding.paneSnapshot.id !== finding.paneId) invalid('Finding pane snapshot does not match its pane.')
    if ((finding.takenBy || finding.resolution) && (!(finding.sentAt || finding.exportedAt) || (finding.takenBy && finding.resolution)))
      invalid('Invalid agent finding state.')
    let previous = 0
    for (const event of finding.history ?? []) {
      if (sequences.has(event.sequence) || event.sequence <= previous || event.sequence > (state.activityCursor ?? 0))
        invalid('Invalid finding event sequence.')
      sequences.add(event.sequence)
      previous = event.sequence
    }
  }
  if ((state.agentSeen ?? 0) > (state.activityCursor ?? 0)) invalid('Invalid activity cursor.')
}).transform(finishState)

const legacyStateSchema = globalSchema.extend({
  workspaces: z.never().optional(), folders: z.never().optional(), activeWorkspaceId: z.never().optional(),
  panes: legacyPanesSchema,
  findings: z.array(z.union([legacyElementFinding, legacyGeneralFinding]))
    .refine(findings => new Set(findings.map(finding => finding.id)).size === findings.length, 'Duplicate finding IDs.')
    .refine(findings => findings.every(finding => !finding.paneSnapshot || finding.paneSnapshot.id === finding.paneId),
      'Finding pane snapshot does not match its pane.'),
  tiling: tilingSchema.optional(),
  layout: z.enum(['columns', 'grid', 'focus']).default('columns'),
  focusPaneId: paneId.nullable().default(null)
}).refine(state => !state.tiling || validTiling(state.tiling, state.panes), 'Invalid pane layout.')
  .transform(({ panes, tiling, layout, focusPaneId, findings, revision, chrome, lastExport, sensitivePaths }) => {
    const first = {
      ...blankWorkspace(DEFAULT_WORKSPACE_ID),
      ...migrateSessions(panes),
      tiling: tiling ?? migrateTiling(layout, panes, focusPaneId)
    }
    const moved: Finding[] = findings.map(finding => ({ ...finding, workspaceId: first.id }))
    return finishState({ revision, chrome, lastExport, sensitivePaths,
      findings: moved, workspaces: [first], folders: [], activeWorkspaceId: first.id })
  })

export const stateSchema = z.union([nestedStateSchema, legacyStateSchema])
