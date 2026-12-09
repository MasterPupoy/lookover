import { zipSync, type Zippable } from 'fflate'
import { crc32, inflateRawSync } from 'node:zlib'
import { z } from 'zod'
import { LIVE_PANE_LIMIT, folderDescendantIds, mapLayout } from '../shared/library'
import { LINK_LIMIT } from '../shared/links'
import type { AppState, DroppedTag, Finding, TagRegistry, Workspace, WorkspaceFilePreview, WorkspaceFileScope, WorkspaceFolder } from '../shared/model'
import { workspaceFileFields as fields } from '../shared/schema'
import { ITEM_TAG_LIMIT, TAG_NAME_LIMIT, itemTags, itemTagsProblem, registryProblem, sameName, tagLabel, tagNames } from '../shared/tags'

const format = 'lookover.workspaces'
const version = 1
const manifest = 'lookover.json'
const mib = 1024 * 1024
export const MAX_FILE_BYTES = 64 * mib
export const MAX_PNG_BYTES = 16 * mib
const maxJsonBytes = 8 * mib
const maxFindings = 1000
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const screenshotEntry = (id: string): string => `screenshots/${id}.png`
const entryName = /^(?:lookover\.json|screenshots\/[A-Za-z0-9-]{1,80}\.png)$/

export class WorkspaceFileError extends Error {}
const fail = (message: string): never => { throw new WorkspaceFileError(message) }

function boundedArray<T extends z.ZodType>(item: T, max: number) {
  return z.preprocess((value, ctx) => {
    if (Array.isArray(value) && value.length > max) {
      ctx.addIssue({ code: 'custom', message: `Expected at most ${max} entries.` })
      return z.NEVER
    }
    return value
  }, z.array(item))
}
// Like stored state, items omit `tags` and `links` instead of writing empty lists.
const nonEmpty = <T extends z.ZodType>(item: T, max: number) =>
  boundedArray(item, max).refine(items => items.length > 0, 'Omit empty lists.').optional()

// Reject oversized trees before asking Zod to descend into them.
const fileTiling = z.preprocess((value, ctx) => {
  const pending = [value && typeof value === 'object' && 'root' in value ? value.root : undefined]
  let nodes = 0
  while (pending.length) {
    const node = pending.pop()
    if (!node || typeof node !== 'object') continue
    if (++nodes > 2 * LIVE_PANE_LIMIT - 1) {
      ctx.addIssue({ code: 'custom', message: 'The pane layout is too large.' })
      return z.NEVER
    }
    if ('first' in node) pending.push(node.first)
    if ('second' in node) pending.push(node.second)
  }
  return value
}, fields.tiling)
const sessionIndex = z.number().int().nonnegative()
// Items name tags as `value` or `namespace:value`, never by registry ID.
const tagLabels = nonEmpty(z.string().max(2 * TAG_NAME_LIMIT + 1), ITEM_TAG_LIMIT)
const fileTags = z.strictObject({
  namespaces: boundedArray(z.strictObject({ name: fields.tagName, exclusive: z.boolean(), colour: fields.colour.optional() }), 1000),
  tags: boundedArray(z.strictObject({ namespace: fields.tagName.nullable(), name: fields.tagName, colour: fields.colour.optional() }), 5000)
})
type FileTags = z.infer<typeof fileTags>
const fileWorkspace = z.strictObject({
  id: fields.id, name: fields.name, folderId: fields.id.nullable(), info: fields.info, tags: tagLabels,
  panes: boundedArray(fields.pane.extend({ session: sessionIndex, tags: tagLabels }), LIVE_PANE_LIMIT), tiling: fileTiling,
  sessions: boundedArray(fields.session, 128),
  links: boundedArray(fields.link.extend({ session: sessionIndex.optional() }), 500)
}).superRefine((workspace, ctx) => {
  const { panes, links, sessions } = workspace
  if (new Set(panes.map(pane => pane.id)).size !== panes.length || !fields.validTiling(workspace.tiling, panes))
    ctx.addIssue({ code: 'custom', message: 'Invalid pane IDs or layout.', path: ['tiling'] })
  if (new Set(links.map(link => link.id)).size !== links.length)
    ctx.addIssue({ code: 'custom', message: 'Duplicate saved link IDs.', path: ['links'] })
  if (panes.some(pane => pane.session >= sessions.length) || links.some(link => link.session !== undefined && link.session >= sessions.length))
    ctx.addIssue({ code: 'custom', message: 'Invalid session reference.', path: ['sessions'] })
})
const findingBase = {
  id: fields.id, workspaceId: fields.id, note: fields.note, timestamp: z.iso.datetime(), archived: z.boolean(),
  tags: tagLabels, links: nonEmpty(fields.findingLink, LINK_LIMIT)
}
const fileFinding = z.discriminatedUnion('kind', [
  fields.selection.extend({ ...findingBase, kind: z.literal('element'), paneId: fields.id, role: fields.role, sensitive: z.boolean() }),
  z.strictObject({ ...findingBase, kind: z.literal('general'), paneId: fields.id.optional(), role: fields.role.optional() })
])

// The file's own registry with synthetic IDs, so the shared tag rules can check it.
function fileRegistry(tags: FileTags | undefined): { registry: TagRegistry; byLabel: Map<string, string> } {
  const namespaces = (tags?.namespaces ?? []).map(({ name, exclusive, colour }, i) => ({ id: `n${i}`, name, exclusive, ...(colour ? { colour } : {}) }))
  const registry: TagRegistry = {
    namespaces,
    tags: (tags?.tags ?? []).map(({ namespace, name, colour }, i) => ({
      id: `t${i}`, namespaceId: namespace === null ? null : namespaces.find(item => item.name === namespace)?.id ?? 'undefined-namespace',
      name, ...(colour ? { colour } : {})
    }))
  }
  return { registry, byLabel: new Map(registry.tags.map(tag => [tagLabel(registry, tag), tag.id])) }
}

const v1 = z.strictObject({
  format: z.literal(format), version: z.literal(version), exportedAt: z.iso.datetime(),
  app: z.strictObject({ version: z.string().min(1).max(80) }),
  root: z.strictObject({ kind: z.enum(['workspace', 'folder']), id: fields.id }),
  tags: fileTags.optional(),
  folders: boundedArray(fields.folder, 500), workspaces: boundedArray(fileWorkspace, 500),
  findings: boundedArray(fileFinding, maxFindings).optional()
}).superRefine((file, ctx) => {
  const invalid = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path })
  const folders = new Set(file.folders.map(folder => folder.id))
  const workspaces = new Set(file.workspaces.map(workspace => workspace.id))
  if (file.root.kind === 'workspace') {
    if (folders.size || file.workspaces.length !== 1 || !workspaces.has(file.root.id) || file.workspaces[0].folderId !== null)
      invalid('The root must be the only workspace, with no parent folder.', ['root'])
  } else if (!fields.validFolders(file.folders) || !folders.has(file.root.id) ||
    file.folders.some(folder => (folder.parentId === null) !== (folder.id === file.root.id))) {
    invalid('The folders must form a single tree rooted at the exported folder.', ['folders'])
  }
  if (workspaces.size !== file.workspaces.length || file.workspaces.some(workspace =>
    file.root.kind === 'folder' && (workspace.folderId === null || !folders.has(workspace.folderId))))
    invalid('Invalid workspace IDs or folder references.', ['workspaces'])

  const { registry, byLabel } = fileRegistry(file.tags)
  const registryIssue = registryProblem(registry)
  if (registryIssue) invalid(registryIssue, ['tags'])
  const used = new Set<string>()
  const checkTags = (labels: string[] | undefined, path: (string | number)[]) => {
    if (!labels) return
    const ids = labels.map(label => byLabel.get(label))
    if (ids.some(id => id === undefined)) return invalid('An item uses a tag that the file does not define.', path)
    const problem = itemTagsProblem(registry, ids as string[])
    if (problem) invalid(problem, path)
    for (const id of ids) used.add(id!)
  }
  file.workspaces.forEach((workspace, i) => {
    checkTags(workspace.tags, ['workspaces', i, 'tags'])
    workspace.panes.forEach((pane, at) => checkTags(pane.tags, ['workspaces', i, 'panes', at, 'tags']))
  })
  const findings = new Set<string>()
  for (const [i, finding] of (file.findings ?? []).entries()) {
    if (findings.has(finding.id) || !workspaces.has(finding.workspaceId))
      invalid('Duplicate finding ID or missing workspace.', ['findings', i])
    findings.add(finding.id)
    if (finding.kind === 'element' && finding.sensitive && (finding.attrs !== undefined || finding.text !== undefined))
      invalid('Sensitive findings cannot include element text or attributes.', ['findings', i])
    checkTags(finding.tags, ['findings', i, 'tags'])
    if (finding.links && new Set(finding.links.map(link => link.url)).size !== finding.links.length)
      invalid('A finding has the same link twice.', ['findings', i, 'links'])
  }
  if (file.tags && (!registry.tags.length || registry.tags.some(tag => !used.has(tag.id)) ||
      registry.namespaces.some(namespace => !registry.tags.some(tag => tag.namespaceId === namespace.id))))
    invalid('The file defines tags that no exported item uses.', ['tags'])
})
type WorkspaceFile = z.infer<typeof v1>
export interface ParsedWorkspaceFile {
  file: WorkspaceFile
  screenshots: ReadonlyMap<string, Uint8Array>
}

function validateV1(value: unknown): WorkspaceFile {
  const result = v1.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  return fail(`Invalid workspace file${issue.path.length ? ` at ${issue.path.join('.')}` : ''}. ${issue.code === 'custom' ? issue.message : issue.code === 'unrecognized_keys' ? 'Unexpected fields.' : 'Unexpected or missing value.'}`)
}

function describe(value: unknown): string {
  if (value === undefined) return 'missing'
  if (typeof value === 'string') return JSON.stringify(value.slice(0, 80))
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return 'a non-scalar value'
}

// All versions share the envelope; each supported version owns its strict schema.
function parseManifest(bytes: Uint8Array): WorkspaceFile {
  if (bytes.length > maxJsonBytes) fail('The workspace JSON exceeds 8 MiB.')
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { return fail('The workspace file does not contain valid UTF-8 JSON.') }
  const header = raw as { format?: unknown; version?: unknown } | null
  if (header?.format !== format)
    fail(`Unknown workspace file format ${describe(header?.format)} (version ${describe(header?.version)}). Expected "${format}"; supported version: ${version}.`)
  switch (header?.version) {
    case 1: return validateV1(raw)
    default: return fail(`Unsupported workspace file version ${describe(header?.version)}. Supported version: ${version}.`)
  }
}

function validatePng(bytes: Uint8Array): void {
  if (bytes.length > MAX_PNG_BYTES) fail('A screenshot exceeds 16 MiB.')
  if (bytes.length < 33 || !pngSignature.every((byte, i) => bytes[i] === byte))
    fail('An attached screenshot is not a PNG.')
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452)
    fail('An attached screenshot has an invalid PNG header.')
  const width = header.getUint32(16), height = header.getUint32(20)
  if (!width || !height || width * height > 32_000_000) fail('An attached screenshot has unsupported dimensions.')
}

interface ZipEntry {
  data: Uint8Array
  method: number
  size: number
  crc: number
}

const damaged = (): never => fail('The workspace ZIP is damaged or incomplete.')

// Reads the central directory without trusting it: every entry must have a matching local
// header, its data must lie before the directory without overlapping another entry, and
// declared sizes are checked against limits before anything is inflated.
function zipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  const earliest = Math.max(0, end - 65535)
  while (end >= earliest) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.length) break
    end--
  }
  if (end < earliest || view.getUint32(end + 4, true)) return damaged()
  const count = view.getUint16(end + 10, true)
  const directoryStart = view.getUint32(end + 16, true)
  if (!count || count > maxFindings + 1 || view.getUint16(end + 8, true) !== count ||
      directoryStart + view.getUint32(end + 12, true) !== end) return damaged()

  const decoder = new TextDecoder('utf-8', { fatal: true })
  const entries = new Map<string, ZipEntry>()
  const ranges: { start: number; end: number }[] = []
  let total = 0
  let central = directoryStart
  for (let i = 0; i < count; i++) {
    if (central + 46 > end || view.getUint32(central, true) !== 0x02014b50) return damaged()
    const flags = view.getUint16(central + 8, true)
    const method = view.getUint16(central + 10, true)
    const crc = view.getUint32(central + 16, true)
    const compressed = view.getUint32(central + 20, true)
    const size = view.getUint32(central + 24, true)
    const nameLength = view.getUint16(central + 28, true)
    const local = view.getUint32(central + 42, true)
    const nameOffset = central + 46
    const next = nameOffset + nameLength + view.getUint16(central + 30, true) + view.getUint16(central + 32, true)
    if ((flags & 1) || view.getUint16(central + 34, true) || (method !== 0 && method !== 8) ||
        (method === 0 && compressed !== size) || next > end || local + 30 > directoryStart ||
        view.getUint32(local, true) !== 0x04034b50 || view.getUint16(local + 6, true) !== flags ||
        view.getUint16(local + 8, true) !== method || view.getUint16(local + 26, true) !== nameLength)
      return damaged()
    const nameBytes = bytes.subarray(nameOffset, nameOffset + nameLength)
    const dataOffset = local + 30 + nameLength + view.getUint16(local + 28, true)
    const dataEnd = dataOffset + compressed
    if (dataEnd > directoryStart || nameBytes.some((byte, index) => byte !== bytes[local + 30 + index])) return damaged()
    let name: string
    try { name = decoder.decode(nameBytes) } catch { return damaged() }
    if (entries.has(name)) fail('The workspace ZIP contains the same entry twice.')
    if (size > (name === manifest ? maxJsonBytes : MAX_PNG_BYTES)) fail('A workspace ZIP entry is larger than Lookover accepts.')
    total += size
    if (total > MAX_FILE_BYTES) fail('The workspace ZIP expands beyond 64 MiB.')
    entries.set(name, { data: bytes.subarray(dataOffset, dataEnd), method, size, crc })
    ranges.push({ start: local, end: dataEnd })
    central = next
  }
  ranges.sort((a, b) => a.start - b.start)
  if (central !== end || ranges.some((range, i) => i > 0 && range.start < ranges[i - 1].end)) return damaged()
  return entries
}

function inflateEntry(entry: ZipEntry): Uint8Array {
  let bytes: Uint8Array
  try {
    // A real output limit, even if the archive lies about its expanded size.
    bytes = entry.method === 0 ? entry.data : inflateRawSync(entry.data, { maxOutputLength: Math.max(1, entry.size) })
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE'
      ? fail('A workspace ZIP entry does not match its recorded size.')
      : damaged()
  }
  if (bytes.length !== entry.size) fail('A workspace ZIP entry does not match its recorded size.')
  if (crc32(bytes) !== entry.crc) fail('A workspace ZIP entry failed its checksum.')
  return bytes
}

export function parseWorkspaceFile(bytes: Uint8Array): ParsedWorkspaceFile {
  if (bytes.length > MAX_FILE_BYTES) fail('The workspace file exceeds 64 MiB.')
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6) || (bytes[2] === 7 && bytes[3] === 8))
  const entries = zip ? zipDirectory(bytes) : undefined
  const file = parseManifest(entries ? inflateEntry(entries.get(manifest) ?? damaged()) : bytes)
  if (zip !== (file.findings !== undefined)) fail('Files with findings must be ZIPs; files without findings must be JSON.')
  const screenshots = new Map<string, Uint8Array>()
  if (entries) {
    // Entry names are checked against this version's layout only after the manifest's version is
    // known: a newer file must report its version, not a name this version does not expect.
    // Only the manifest and flat screenshot names pass: no directories, `..`, absolute or Windows paths.
    const expected = new Map(file.findings!.filter(finding => finding.kind === 'element' && !finding.sensitive)
      .map(finding => [screenshotEntry(finding.id), finding.id]))
    for (const name of entries.keys()) {
      if (!entryName.test(name)) fail('The workspace ZIP contains an unexpected entry name.')
      if (name !== manifest && !expected.has(name)) fail('The workspace ZIP contains a screenshot without a matching finding.')
    }
    for (const [name, id] of expected) {
      const bytes = inflateEntry(entries.get(name) ?? fail('The workspace ZIP is missing a finding screenshot.'))
      validatePng(bytes)
      screenshots.set(id, bytes)
    }
  }
  return { file, screenshots }
}

function fileId(prefix: string, i: number): string { return `${prefix}${i + 1}` }
const tagsField = (tags: string[]) => tags.length ? { tags } : {}

export function prepareWorkspaceFile(state: AppState, scope: WorkspaceFileScope, includeFindings: boolean, appVersion: string, exportedAt: string) {
  const folderIds = scope.kind === 'folder' ? folderDescendantIds(state.folders, scope.id) : undefined
  const sourceFolders = folderIds ? state.folders.filter(folder => folderIds.has(folder.id)) : []
  const sourceWorkspaces = state.workspaces.filter(workspace => folderIds ? workspace.folderId !== null && folderIds.has(workspace.folderId) : workspace.id === scope.id)
  const foldersById = new Map(sourceFolders.map(({ id }, i) => [id, fileId('f', i)]))
  const workspacesById = new Map(sourceWorkspaces.map(({ id }, i) => [id, fileId('w', i)]))
  const rootId = (folderIds ? foldersById : workspacesById).get(scope.id) ?? fail('The export selection no longer exists.')
  const registry = state.tagRegistry
  const usedTags = new Set<string>()
  const labels = (ids: readonly string[] | undefined) => {
    for (const tag of itemTags(registry, ids)) usedTags.add(tag.id)
    return tagsField(tagNames(registry, ids))
  }
  const panesByWorkspace = new Map<string, Map<string, string>>()
  const folders = sourceFolders.map(({ id, name, parentId }) => ({
    id: foldersById.get(id)!, name, parentId: id === scope.id ? null : foldersById.get(parentId!)!
  }))
  const workspaces = sourceWorkspaces.map(({ id, name, folderId, info, panes, sessions, tiling, links, tags }) => {
    const paneIds = new Map(panes.map(({ id }, i) => [id, fileId('p', i)]))
    panesByWorkspace.set(id, paneIds)
    const sessionIndices = new Map(sessions.map(({ id }, i) => [id, i]))
    return {
      id: workspacesById.get(id)!, name, folderId: folderIds ? foldersById.get(folderId!)! : null, info: info ?? '', ...labels(tags),
      panes: panes.map(({ id, label, startUrl, width, context, session, tags }) => ({
        id: paneIds.get(id)!, label, startUrl, width, context, session: sessionIndices.get(session)!, ...labels(tags)
      })),
      sessions: sessions.map(({ name, colour }) => ({ name, colour })),
      tiling: mapLayout(tiling, paneIds),
      links: links.map(({ label, url, session }, i) => ({
        id: fileId('l', i), label, url, session: session === undefined ? undefined : sessionIndices.get(session)
      }))
    }
  })
  const captures = new Map<string, string>()
  const findings: WorkspaceFile['findings'] = includeFindings ? [] : undefined
  if (findings) for (const source of state.findings) {
    if (!source.workspaceId || !workspacesById.has(source.workspaceId)) continue
    if (findings.length >= maxFindings) fail('A workspace file can include at most 1000 findings.')
    const id = fileId('n', findings.length)
    const base = {
      id, workspaceId: workspacesById.get(source.workspaceId)!, note: source.note, timestamp: source.timestamp, archived: Boolean(source.archivedAt),
      ...labels(source.tags),
      // The agent's resolve link is agent data and stays out of the file.
      ...(source.links?.length ? { links: source.links.map(({ url, label }) => ({ url, ...(label ? { label } : {}) })) } : {})
    }
    const paneIds = panesByWorkspace.get(source.workspaceId)!
    let paneId: string | undefined
    if (source.paneId) {
      paneId = paneIds.get(source.paneId) ?? fileId('p', paneIds.size)
      paneIds.set(source.paneId, paneId)
    }
    if (source.kind === 'general') {
      findings.push({ ...base, kind: source.kind, paneId, role: source.role })
      continue
    }
    const { bbox, viewport, title, tag, selector, text, attrs, role, url } = source
    // Sensitive-path findings were reduced when captured; their URL has no query or fragment.
    const sensitive = source.screenshot === 'skipped: sensitive path'
    if (!sensitive) {
      if (source.screenshot !== `${source.id}.png`) fail('A finding has an invalid local screenshot reference.')
      captures.set(id, source.screenshot)
    }
    // href is inert capture context, but an embedded HTTP login should not cross the file boundary.
    let safeAttrs = sensitive ? undefined : attrs
    if (safeAttrs?.href) {
      let hasCredentials = false
      try { const href = new URL(safeAttrs.href, url); hasCredentials = Boolean(href.username || href.password) } catch { /* Literal attribute. */ }
      if (hasCredentials) { const { href: _href, ...keep } = safeAttrs; safeAttrs = keep }
    }
    findings.push({ ...base, kind: source.kind, paneId: paneId!, role, sensitive, url,
      title, selector, tag, bbox, viewport, text: sensitive ? undefined : text, attrs: safeAttrs })
  }
  // Only the namespaces and tags the exported items use, in registry order.
  const exportedTags = registry.tags.filter(tag => usedTags.has(tag.id))
  const tags = exportedTags.length ? {
    namespaces: registry.namespaces.filter(namespace => exportedTags.some(tag => tag.namespaceId === namespace.id))
      .map(({ name, exclusive, colour }) => ({ name, exclusive, ...(colour ? { colour } : {}) })),
    tags: exportedTags.map(({ namespaceId, name, colour }) => ({
      namespace: namespaceId === null ? null : registry.namespaces.find(item => item.id === namespaceId)!.name, name, ...(colour ? { colour } : {})
    }))
  } : undefined
  return {
    file: validateV1({ format, version, exportedAt, app: { version: appVersion }, root: { kind: scope.kind, id: rootId }, tags, folders, workspaces, findings }),
    captures
  }
}

export async function encodeWorkspaceFile(file: WorkspaceFile, captures: ReadonlyMap<string, string>, readCapture: (name: string) => Promise<Uint8Array>): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(JSON.stringify(file, null, 2))
  if (bytes.length > maxJsonBytes) fail('The workspace JSON exceeds 8 MiB.')
  if (!file.findings) return bytes
  const entries: Zippable = { [manifest]: bytes }
  let total = bytes.length
  for (const [id, name] of captures) {
    const screenshot = await readCapture(name)
    validatePng(screenshot)
    total += screenshot.length
    if (total > MAX_FILE_BYTES) fail('The uncompressed workspace ZIP exceeds 64 MiB.')
    entries[screenshotEntry(id)] = [screenshot, { level: 0 }]
  }
  const zip = zipSync(entries)
  if (zip.length > MAX_FILE_BYTES) fail('The workspace ZIP exceeds 64 MiB.')
  return zip
}

export function workspaceFileName({ root, folders, workspaces }: WorkspaceFile): string {
  return (root.kind === 'folder' ? folders : workspaces).find(item => item.id === root.id)!.name
}

// Merges the file's tags into the local registry by name, ignoring case. Existing namespaces
// and tags keep their local settings; missing ones are appended with the file's settings.
function mergeTags(local: TagRegistry, tags: FileTags | undefined, newId: () => string) {
  const namespaces = [...local.namespaces]
  const registryTags = [...local.tags]
  const namespaceIds = new Map<string, string>()
  const ids = new Map<string, string>()
  let created = 0
  for (const { name, exclusive, colour } of tags?.namespaces ?? []) {
    let id = namespaces.find(item => sameName(item.name, name))?.id
    if (!id) {
      id = newId()
      namespaces.push({ id, name, exclusive, ...(colour ? { colour } : {}) })
    }
    namespaceIds.set(name, id)
  }
  for (const { namespace, name, colour } of tags?.tags ?? []) {
    const namespaceId = namespace === null ? null : namespaceIds.get(namespace)!
    let id = registryTags.find(item => item.namespaceId === namespaceId && sameName(item.name, name))?.id
    if (!id) {
      id = newId()
      registryTags.push({ id, namespaceId, name, ...(colour ? { colour } : {}) })
      created++
    }
    ids.set(namespace === null ? name : `${namespace}:${name}`, id)
  }
  return { registry: { namespaces, tags: registryTags }, ids, created }
}

const excerpt = (note: string) => {
  const line = note.trim().split('\n')[0].trim()
  return line.length > 40 ? `${line.slice(0, 39)}…` : line
}

export function prepareWorkspaceImport(state: AppState, { file, screenshots }: ParsedWorkspaceFile, destination: string | null, newId: () => string, now: string) {
  if (destination !== null && !state.folders.some(folder => folder.id === destination)) fail('The destination folder no longer exists. Choose another folder.')
  const folderIds = new Map(file.folders.map(folder => [folder.id, newId()]))
  const workspaceIds = new Map(file.workspaces.map(workspace => [workspace.id, newId()]))
  const namesByFolder = new Map<string | null, Set<string>>()
  function names(parent: string | null): Set<string> {
    let used = namesByFolder.get(parent)
    if (!used) { used = new Set(); namesByFolder.set(parent, used) }
    return used
  }
  for (const folder of state.folders) names(folder.parentId).add(folder.name.toLowerCase())
  for (const workspace of state.workspaces) names(workspace.folderId).add(workspace.name.toLowerCase())
  function availableName(name: string, parent: string | null): string {
    const used = names(parent)
    let candidate = name
    for (let i = 2; used.has(candidate.toLowerCase()); i++) {
      const suffix = ` ${i}`
      const prefix = name.slice(0, 120 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
      candidate = prefix + suffix
    }
    used.add(candidate.toLowerCase())
    return candidate
  }

  const merged = mergeTags(state.tagRegistry, file.tags, newId)
  const registry = merged.registry
  const droppedTags: DroppedTag[] = []
  // In a local exclusive namespace, an item keeps its first value in file order; the rest are reported.
  function importTags(labels: string[] | undefined, item: string): { tags?: string[] } {
    if (!labels) return {}
    const kept: string[] = []
    const held = new Map<string, string>()
    for (const label of labels) {
      const id = merged.ids.get(label)!
      const tag = registry.tags.find(entry => entry.id === id)!
      const namespace = registry.namespaces.find(entry => entry.id === tag.namespaceId)
      if (namespace?.exclusive) {
        const first = held.get(namespace.id)
        if (first) {
          droppedTags.push({ item, tag: tagLabel(registry, tag), kept: tagLabel(registry, registry.tags.find(entry => entry.id === first)!) })
          continue
        }
        held.set(namespace.id, id)
      }
      kept.push(id)
    }
    return { tags: itemTags(registry, kept).map(tag => tag.id) }
  }

  let name = workspaceFileName(file)
  const folders: WorkspaceFolder[] = file.folders.map(source => {
    const parentId = source.parentId === null ? destination : folderIds.get(source.parentId)!
    const folder = { id: folderIds.get(source.id)!, parentId, name: availableName(source.name, parentId) }
    if (file.root.kind === 'folder' && source.id === file.root.id) name = folder.name
    return folder
  })
  const paneIdsByWorkspace = new Map<string, Map<string, string>>()
  const workspaceNames = new Map(file.workspaces.map(workspace => [workspace.id, workspace.name]))
  const workspaces: Workspace[] = file.workspaces.map(source => {
    const sessions = source.sessions.map(session => ({ ...session, id: newId() }))
    const paneIds = new Map(source.panes.map(pane => [pane.id, newId()]))
    paneIdsByWorkspace.set(source.id, paneIds)
    const folderId = source.folderId === null ? destination : folderIds.get(source.folderId)!
    const workspace: Workspace = {
      id: workspaceIds.get(source.id)!, folderId, name: availableName(source.name, folderId), info: source.info,
      ...importTags(source.tags, `Workspace “${source.name}”`),
      sessions,
      panes: source.panes.map(({ tags, ...pane }) => ({
        ...pane, id: paneIds.get(pane.id)!, session: sessions[pane.session].id, ...importTags(tags, `Pane “${pane.label}” in ${source.name}`)
      })),
      links: source.links.map(link => ({ ...link, id: newId(), session: link.session === undefined ? undefined : sessions[link.session].id })),
      tiling: mapLayout(source.tiling, paneIds), lastOpenedAt: null
    }
    if (file.root.kind === 'workspace') name = workspace.name
    return workspace
  })
  const captures = new Map<string, Uint8Array>()
  const findings: Finding[] = (file.findings ?? []).map(source => {
    const id = newId()
    let paneId: string | undefined
    if (source.paneId) {
      const paneIds = paneIdsByWorkspace.get(source.workspaceId)!
      paneId = paneIds.get(source.paneId) ?? newId()
      paneIds.set(source.paneId, paneId)
    }
    const described = excerpt(source.note)
    const base = {
      id, workspaceId: workspaceIds.get(source.workspaceId)!, note: source.note, timestamp: source.timestamp, archivedAt: source.archived ? now : undefined,
      ...importTags(source.tags, `${described ? `Finding “${described}”` : 'A finding without a note'} in ${workspaceNames.get(source.workspaceId)}`),
      ...(source.links ? { links: source.links.map(link => ({ id: newId(), ...link })) } : {})
    }
    if (source.kind === 'general') return { ...base, kind: source.kind, paneId, role: source.role }
    const { role, sensitive, url, title, selector, tag, bbox, viewport, text, attrs } = source
    const screenshot = sensitive ? 'skipped: sensitive path' : `${id}.png`
    if (!sensitive) captures.set(screenshot, screenshots.get(source.id)!)
    return { ...base, kind: source.kind, paneId: paneId!, role, url, title, selector, tag, bbox, viewport, text, attrs, screenshot }
  })
  // The same shared rules that guard review:tags and the stored state.
  const problem = registryProblem(registry) ?? [...workspaces, ...workspaces.flatMap(workspace => workspace.panes), ...findings]
    .map(item => item.tags && itemTagsProblem(registry, item.tags)).find(Boolean)
  if (problem) fail(`The imported tags are invalid. ${problem}`)
  const next: AppState = {
    ...state, tagRegistry: registry,
    folders: [...state.folders, ...folders], workspaces: [...state.workspaces, ...workspaces], findings: [...state.findings, ...findings]
  }
  return { next, captures, name, droppedTags, newTags: merged.created }
}

export function previewWorkspaceFile(state: AppState, parsed: ParsedWorkspaceFile, token: string): WorkspaceFilePreview {
  const { file, screenshots } = parsed
  let count = 0
  const { droppedTags, newTags } = prepareWorkspaceImport(state, parsed, null, () => `preview-${++count}`, new Date(0).toISOString())
  return {
    token, kind: file.root.kind, name: workspaceFileName(file), folders: file.folders.length, workspaces: file.workspaces.length,
    panes: file.workspaces.reduce((total, workspace) => total + workspace.panes.length, 0),
    sessions: file.workspaces.reduce((total, workspace) => total + workspace.sessions.length, 0),
    findings: file.findings?.length ?? 0, screenshots: screenshots.size,
    tags: file.tags?.tags.length ?? 0, newTags,
    links: file.workspaces.reduce((total, workspace) => total + workspace.links.length, 0) +
      (file.findings ?? []).reduce((total, finding) => total + (finding.links?.length ?? 0), 0),
    droppedTags
  }
}
