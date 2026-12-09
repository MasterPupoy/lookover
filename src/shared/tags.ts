import { projectWorkspace, storedState } from './library'
import type { AppState, RoleColour, Tag, TagCommand, TagCondition, TagNamespace, TagRegistry, TagTarget } from './model'

// Tags are one domain model for every taggable item (findings, panes, workspaces; later list items).
// Items hold registry IDs; main applies every change through `applyTagCommand`, so these rules
// (unique names, exclusive namespaces, rename and delete propagation) hold whatever the UI sends.

export const TAG_NAME_LIMIT = 40
export const ITEM_TAG_LIMIT = 100

export interface TagUsage { findings: number; panes: number; workspaces: number }
interface Tagged { tags?: string[] }
type TagState = Pick<AppState, 'findings' | 'workspaces' | 'tagRegistry'>

export const emptyTagRegistry = (): TagRegistry => ({ namespaces: [], tags: [] })

const fold = (name: string) => name.normalize('NFC').toLowerCase()
export const sameName = (a: string, b: string) => fold(a) === fold(b)

/** Returns why a trimmed namespace or tag name is not allowed, or undefined when it is valid. */
export function tagNameProblem(name: string): string | undefined {
  if (!name) return 'Enter a name for each part of the tag.'
  if (name !== name.trim()) return 'Remove spaces at the start or end of the name.'
  if (name.length > TAG_NAME_LIMIT) return `Use at most ${TAG_NAME_LIMIT} characters for each part of a tag.`
  if (name.includes(':')) return 'Use a single colon, between the namespace and the value.'
  if (/[\p{Cc}\p{Cf}]/u.test(name)) return 'Remove control characters from the name.'
}

function cleanName(name: string): string {
  const trimmed = name.trim()
  const problem = tagNameProblem(trimmed)
  if (problem) throw new Error(problem)
  return trimmed
}

/** Parses typed tag text: `flaky` is a plain tag, `severity:high` is value `high` in namespace `severity`. */
export function parseTagText(text: string): { namespace: string | null; name: string } {
  const parts = text.split(':')
  if (parts.length > 2) throw new Error('Use a single colon, between the namespace and the value.')
  if (parts.length === 1) return { namespace: null, name: cleanName(parts[0]) }
  return { namespace: cleanName(parts[0]), name: cleanName(parts[1]) }
}

export const findNamespace = (registry: TagRegistry, name: string) =>
  registry.namespaces.find(item => sameName(item.name, name))

export function findTag(registry: TagRegistry, namespaceId: string | null, name: string): Tag | undefined {
  return registry.tags.find(item => item.namespaceId === namespaceId && sameName(item.name, name))
}

/** Finds the tag that typed text names, without creating anything. */
export function findTagText(registry: TagRegistry, text: string): Tag | undefined {
  const parsed = parseTagText(text)
  if (!parsed.namespace) return findTag(registry, null, parsed.name)
  const namespace = findNamespace(registry, parsed.namespace)
  return namespace && findTag(registry, namespace.id, parsed.name)
}

export function tagLabel(registry: TagRegistry, tag: Tag): string {
  const namespace = tag.namespaceId && registry.namespaces.find(item => item.id === tag.namespaceId)
  return namespace ? `${namespace.name}:${tag.name}` : tag.name
}

/** A tag without its own colour shows its namespace colour. */
export function tagColour(registry: TagRegistry, tag: Tag): RoleColour | undefined {
  return tag.colour ?? (tag.namespaceId ? registry.namespaces.find(item => item.id === tag.namespaceId)?.colour : undefined)
}

/** The item's tags in registry order; unknown IDs are skipped. */
export function itemTags(registry: TagRegistry, ids: readonly string[] | undefined): Tag[] {
  if (!ids?.length) return []
  const held = new Set(ids)
  return registry.tags.filter(tag => held.has(tag.id))
}

export const tagNames = (registry: TagRegistry, ids: readonly string[] | undefined): string[] =>
  itemTags(registry, ids).map(tag => tagLabel(registry, tag))

export function conditionLabel(registry: TagRegistry, condition: TagCondition): string {
  if ('namespaceId' in condition) {
    const namespace = registry.namespaces.find(item => item.id === condition.namespaceId)
    return `${namespace?.name ?? 'Unknown'}: any`
  }
  const tag = registry.tags.find(item => item.id === condition.tagId)
  return tag ? tagLabel(registry, tag) : 'Unknown tag'
}

export function conditionExists(registry: TagRegistry, condition: TagCondition): boolean {
  return 'namespaceId' in condition
    ? registry.namespaces.some(item => item.id === condition.namespaceId)
    : registry.tags.some(item => item.id === condition.tagId)
}

/** Filters are AND: an item matches when it satisfies every condition. */
export function matchesTags(registry: TagRegistry, ids: readonly string[] | undefined, conditions: readonly TagCondition[]): boolean {
  if (!conditions.length) return true
  if (!ids?.length) return false
  return conditions.every(condition => 'tagId' in condition
    ? ids.includes(condition.tagId)
    : ids.some(id => registry.tags.find(tag => tag.id === id)?.namespaceId === condition.namespaceId))
}

/** Stable sort by the item's value in one namespace (registry order); untagged items go last. */
export function sortByNamespace<T extends Tagged>(registry: TagRegistry, items: readonly T[], namespaceId: string): T[] {
  const rank = new Map(registry.tags.filter(tag => tag.namespaceId === namespaceId).map((tag, index) => [tag.id, index]))
  const key = (item: T) => Math.min(Infinity, ...(item.tags ?? []).map(id => rank.get(id) ?? Infinity))
  return items.map((item, index) => ({ item, index, key: key(item) }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(entry => entry.item)
}

/** Returns why an item's tag IDs are invalid against the registry, or undefined. */
export function itemTagsProblem(registry: TagRegistry, ids: readonly string[]): string | undefined {
  if (ids.length > ITEM_TAG_LIMIT) return `An item can have at most ${ITEM_TAG_LIMIT} tags.`
  if (new Set(ids).size !== ids.length) return 'An item has the same tag twice.'
  const seen = new Set<string>()
  for (const id of ids) {
    const tag = registry.tags.find(item => item.id === id)
    if (!tag) return 'An item uses a tag that is not defined.'
    const namespace = tag.namespaceId && registry.namespaces.find(item => item.id === tag.namespaceId)
    if (!namespace || !namespace.exclusive) continue
    if (seen.has(namespace.id)) return `An item has more than one ${namespace.name} tag, but ${namespace.name} is exclusive.`
    seen.add(namespace.id)
  }
}

export function registryProblem(registry: TagRegistry): string | undefined {
  const ids = [...registry.namespaces, ...registry.tags].map(item => item.id)
  if (new Set(ids).size !== ids.length) return 'Tag and namespace IDs must be unique.'
  for (const [index, namespace] of registry.namespaces.entries()) {
    if (registry.namespaces.some((other, at) => at < index && sameName(other.name, namespace.name)))
      return `The namespace name ${namespace.name} is used twice.`
  }
  for (const [index, tag] of registry.tags.entries()) {
    if (tag.namespaceId !== null && !registry.namespaces.some(item => item.id === tag.namespaceId))
      return `The tag ${tag.name} belongs to a namespace that is not defined.`
    if (registry.tags.some((other, at) => at < index && other.namespaceId === tag.namespaceId && sameName(other.name, tag.name)))
      return `The tag ${tagLabel(registry, tag)} is defined twice.`
  }
}

/** Adds a tag to an item's tag list; in an exclusive namespace it replaces the item's other value. */
export function withTag(registry: TagRegistry, ids: readonly string[] | undefined, tagId: string): string[] {
  const tag = requireTag(registry, tagId)
  const namespace = tag.namespaceId ? registry.namespaces.find(item => item.id === tag.namespaceId) : undefined
  const kept = (ids ?? []).filter(id => id !== tagId &&
    !(namespace?.exclusive && registry.tags.find(item => item.id === id)?.namespaceId === namespace.id))
  if (kept.length >= ITEM_TAG_LIMIT) throw new Error(`An item can have at most ${ITEM_TAG_LIMIT} tags.`)
  return itemTags(registry, [...kept, tagId]).map(item => item.id)
}

export const withoutTags = (ids: readonly string[] | undefined, removed: ReadonlySet<string>): string[] =>
  (ids ?? []).filter(id => !removed.has(id))

function setTags<T extends Tagged>(item: T, tags: string[]): T {
  if (tags.length) return { ...item, tags }
  if (!item.tags) return item
  const { tags: _tags, ...rest } = item
  return rest as T
}

function requireTag(registry: TagRegistry, id: string): Tag {
  const tag = registry.tags.find(item => item.id === id)
  if (!tag) throw new Error('That tag no longer exists.')
  return tag
}

function requireNamespace(registry: TagRegistry, id: string): TagNamespace {
  const namespace = registry.namespaces.find(item => item.id === id)
  if (!namespace) throw new Error('That namespace no longer exists.')
  return namespace
}

/** Counts the findings, panes and workspaces that hold any of the given tags. */
export function tagUsage(state: Pick<AppState, 'findings' | 'workspaces'>, tagIds: ReadonlySet<string>): TagUsage {
  const uses = (item: Tagged) => !!item.tags?.some(id => tagIds.has(id))
  return {
    findings: state.findings.filter(uses).length,
    panes: state.workspaces.reduce((count, workspace) => count + workspace.panes.filter(uses).length, 0),
    workspaces: state.workspaces.filter(uses).length
  }
}

export const usageTotal = (usage: TagUsage) => usage.findings + usage.panes + usage.workspaces
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
export const usageText = (usage: TagUsage) =>
  `${plural(usage.findings, 'finding')}, ${plural(usage.panes, 'pane')} and ${plural(usage.workspaces, 'workspace')}`

export const namespaceTagIds = (registry: TagRegistry, namespaceId: string) =>
  new Set(registry.tags.filter(tag => tag.namespaceId === namespaceId).map(tag => tag.id))

/** Counts items holding two or more tags of the namespace; they block making it exclusive. */
export function exclusiveConflicts(state: TagState, namespaceId: string): number {
  const ids = namespaceTagIds(state.tagRegistry, namespaceId)
  const conflicts = (item: Tagged) => (item.tags ?? []).filter(id => ids.has(id)).length > 1
  return state.findings.filter(conflicts).length +
    state.workspaces.reduce((count, workspace) => count + Number(conflicts(workspace)) + workspace.panes.filter(conflicts).length, 0)
}

function mapItems(state: AppState, change: (tags: readonly string[]) => string[]): AppState {
  const update = <T extends Tagged>(item: T) => item.tags ? setTags(item, change(item.tags)) : item
  const workspaces = state.workspaces.map(workspace => update({ ...workspace, panes: workspace.panes.map(update) }))
  return projectWorkspace(storedState({ ...state, workspaces, findings: state.findings.map(update) }), state.liveWorkspaceIds)
}

/** The taggable item a target names, or undefined when it no longer exists. */
export function taggedItem(state: Pick<AppState, 'findings' | 'workspaces'>, target: TagTarget): Tagged | undefined {
  switch (target.kind) {
    case 'finding': return state.findings.find(item => item.id === target.id)
    case 'workspace': return state.workspaces.find(item => item.id === target.id)
    case 'pane': return state.workspaces.flatMap(workspace => workspace.panes).find(item => item.id === target.id)
  }
}

function targetTags(state: AppState, target: TagTarget): string[] | undefined {
  const item = taggedItem(state, target)
  if (!item) throw new Error(`That ${target.kind} no longer exists.`)
  return item.tags
}

function setTargetTags(state: AppState, target: TagTarget, tags: string[]): AppState {
  if (target.kind === 'finding')
    return { ...state, findings: state.findings.map(item => item.id === target.id ? setTags(item, tags) : item) }
  const workspaces = state.workspaces.map(workspace => target.kind === 'workspace'
    ? workspace.id === target.id ? setTags(workspace, tags) : workspace
    : workspace.panes.some(pane => pane.id === target.id)
      ? { ...workspace, panes: workspace.panes.map(pane => pane.id === target.id ? setTags(pane, tags) : pane) }
      : workspace)
  return projectWorkspace(storedState({ ...state, workspaces }), state.liveWorkspaceIds)
}

const withRegistry = (state: AppState, tagRegistry: TagRegistry): AppState => ({ ...state, tagRegistry })
const colourField = (colour: RoleColour | null | undefined) => colour ? { colour } : {}

function ensureTag(state: AppState, text: string, colour: RoleColour | null | undefined, id: () => string) {
  const parsed = parseTagText(text)
  let registry = state.tagRegistry
  let namespaceId: string | null = null
  if (parsed.namespace) {
    const namespace = findNamespace(registry, parsed.namespace)
    if (namespace) namespaceId = namespace.id
    else {
      namespaceId = id()
      registry = { ...registry, namespaces: [...registry.namespaces, { id: namespaceId, name: parsed.namespace, exclusive: false }] }
    }
  }
  const existing = findTag(registry, namespaceId, parsed.name)
  if (existing) return { registry, tag: existing, created: false }
  const tag: Tag = { id: id(), namespaceId, name: parsed.name, ...colourField(colour) }
  return { registry: { ...registry, tags: [...registry.tags, tag] }, tag, created: true }
}

function applyToTarget(state: AppState, target: TagTarget, tagId: string): AppState {
  const current = targetTags(state, target)
  const next = withTag(state.tagRegistry, current, tagId)
  if (current && next.length === current.length && next.every((id, index) => id === current[index])) return state
  return setTargetTags(state, target, next)
}

function requireUses(state: AppState, ids: ReadonlySet<string>, uses: number): void {
  if (usageTotal(tagUsage(state, ids)) !== uses) throw new Error('Tag use changed while you were confirming. Check the new counts and try again.')
}

/** Applies one validated tag command. Returns the same state object when nothing changes. */
export function applyTagCommand(state: AppState, command: TagCommand, id: () => string): AppState {
  const registry = state.tagRegistry
  switch (command.kind) {
    case 'apply':
      requireTag(registry, command.tagId)
      return applyToTarget(state, command.target, command.tagId)
    case 'remove': {
      const current = targetTags(state, command.target)
      if (!current?.includes(command.tagId)) return state
      return setTargetTags(state, command.target, current.filter(item => item !== command.tagId))
    }
    case 'create': {
      if (command.target) targetTags(state, command.target)
      const ensured = ensureTag(state, command.text, command.colour, id)
      if (!command.target && !ensured.created) throw new Error(`The tag ${tagLabel(ensured.registry, ensured.tag)} already exists.`)
      const next = withRegistry(state, ensured.registry)
      return command.target ? applyToTarget(next, command.target, ensured.tag.id) : next
    }
    case 'createNamespace': {
      const name = cleanName(command.name)
      if (findNamespace(registry, name)) throw new Error(`The namespace ${name} already exists.`)
      const namespace: TagNamespace = { id: id(), name, exclusive: command.exclusive, ...colourField(command.colour) }
      return withRegistry(state, { ...registry, namespaces: [...registry.namespaces, namespace] })
    }
    case 'editNamespace': {
      const namespace = requireNamespace(registry, command.id)
      const name = cleanName(command.name)
      const clash = findNamespace(registry, name)
      if (clash && clash.id !== namespace.id) throw new Error(`The namespace ${clash.name} already exists. Choose another name.`)
      if (command.exclusive && !namespace.exclusive) {
        const conflicts = exclusiveConflicts(state, namespace.id)
        if (conflicts) throw new Error(`${namespace.name} can't be exclusive: ${conflicts} ${conflicts === 1 ? 'item has' : 'items have'} more than one ${namespace.name} tag. Remove the extra tags first.`)
      }
      const edited: TagNamespace = { id: namespace.id, name, exclusive: command.exclusive, ...colourField(command.colour) }
      return withRegistry(state, { ...registry, namespaces: registry.namespaces.map(item => item.id === namespace.id ? edited : item) })
    }
    case 'editTag': {
      const tag = requireTag(registry, command.id)
      const name = cleanName(command.name)
      const clash = findTag(registry, tag.namespaceId, name)
      if (clash && clash.id !== tag.id) throw new Error(`The tag ${tagLabel(registry, clash)} already exists. Choose another name.`)
      const edited: Tag = { id: tag.id, namespaceId: tag.namespaceId, name, ...colourField(command.colour) }
      return withRegistry(state, { ...registry, tags: registry.tags.map(item => item.id === tag.id ? edited : item) })
    }
    case 'deleteTag': {
      requireTag(registry, command.id)
      const removed = new Set([command.id])
      requireUses(state, removed, command.uses)
      return mapItems(withRegistry(state, { ...registry, tags: registry.tags.filter(item => item.id !== command.id) }),
        tags => withoutTags(tags, removed))
    }
    case 'deleteNamespace': {
      requireNamespace(registry, command.id)
      const removed = namespaceTagIds(registry, command.id)
      requireUses(state, removed, command.uses)
      return mapItems(withRegistry(state, {
        namespaces: registry.namespaces.filter(item => item.id !== command.id),
        tags: registry.tags.filter(item => !removed.has(item.id))
      }), tags => withoutTags(tags, removed))
    }
  }
}
