import { roleColours, type AppState, type RoleColour, type Tag, type TagCommand, type TagCondition, type TagNamespace, type TagRegistry, type TagTarget } from '../../shared/model'
import { conditionLabel, findTagText, itemTags, namespaceTagIds, TAG_NAME_LIMIT, taggedItem, tagColour, tagLabel, tagUsage, usageText, usageTotal } from '../../shared/tags'
import { colourNames } from './library'
import './tags.css'

// Every tag change goes through `change` (main's review:tags), which applies the shared domain rules.
export interface TagUI {
  chips(ids: readonly string[] | undefined, limit?: number): HTMLElement
  conditionChips(conditions: readonly TagCondition[], change: (next: TagCondition[]) => void): HTMLElement[]
  openPicker(target: TagTarget, anchor: HTMLElement, name: string): void
  openFilter(anchor: HTMLElement, title: string, get: () => readonly TagCondition[], change: (next: TagCondition[]) => void): void
  openManager(): void
  refresh(): void
}

interface Panel { dialog: HTMLDialogElement; body: HTMLElement; footer: HTMLElement; error: HTMLElement; render: () => void }

const textLimit = TAG_NAME_LIMIT * 2 + 1
const uses = (count: number) => `${count} ${count === 1 ? 'use' : 'uses'}`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}
function button(text: string, action: () => void, cls = '', name?: string): HTMLButtonElement {
  const node = el('button', cls, text)
  node.type = 'button'
  if (name) node.setAttribute('aria-label', name)
  node.addEventListener('click', action)
  return node
}
function field(label: string, control: HTMLElement): HTMLLabelElement {
  const node = el('label', 'lo-ws-field')
  node.append(el('span', '', label), control)
  return node
}
function colourSelect(empty: string, value: RoleColour | undefined): HTMLSelectElement {
  const select = el('select')
  select.add(new Option(empty, ''))
  roleColours.forEach((colour, index) => select.add(new Option(colourNames[index], colour)))
  select.value = value ?? ''
  return select
}
const chosenColour = (select: HTMLSelectElement) => (select.value || null) as RoleColour | null
const sameCondition = (a: TagCondition, b: TagCondition) =>
  'tagId' in a ? 'tagId' in b && a.tagId === b.tagId : 'namespaceId' in b && a.namespaceId === b.namespaceId
const conditionKey = (condition: TagCondition) => 'tagId' in condition ? `tag:${condition.tagId}` : `namespace:${condition.namespaceId}`
const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : 'The tag change failed.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

function chip(registry: TagRegistry, tag: Tag): HTMLElement {
  const label = tagLabel(registry, tag)
  const node = el('span', 'tag-chip', label)
  node.title = label
  const colour = tagColour(registry, tag)
  if (colour) node.style.setProperty('--tag-colour', colour)
  return node
}

function groups(registry: TagRegistry): { namespace?: TagNamespace; tags: Tag[] }[] {
  return [
    ...registry.namespaces.map(namespace => ({ namespace, tags: registry.tags.filter(tag => tag.namespaceId === namespace.id) })),
    { tags: registry.tags.filter(tag => tag.namespaceId === null) }
  ]
}

function place(dialog: HTMLDialogElement, anchor: HTMLElement): void {
  const box = dialog.getBoundingClientRect()
  const rect = anchor.isConnected ? anchor.getBoundingClientRect() : undefined
  if (!rect) {
    dialog.style.left = `${Math.max(6, (innerWidth - box.width) / 2)}px`
    dialog.style.top = `${Math.max(6, (innerHeight - box.height) / 3)}px`
    return
  }
  dialog.style.left = `${Math.max(6, Math.min(rect.left, innerWidth - box.width - 6))}px`
  const below = rect.bottom + 4
  dialog.style.top = `${below + box.height <= innerHeight - 6 ? below : Math.max(6, rect.top - 4 - box.height)}px`
}

export function createTagUI(options: { getState: () => AppState; change: (command: TagCommand) => Promise<AppState> }): TagUI {
  const { getState, change } = options
  const panels = new Set<Panel>()

  function panel(id: string, title: string, variant: string): Panel {
    for (const existing of panels) if (existing.dialog.id === id) existing.dialog.close()
    const dialog = el('dialog', `lo-ws-dialog tag-dialog ${variant}`)
    dialog.id = id
    dialog.setAttribute('aria-labelledby', `${id}-title`)
    const heading = el('h2', '', title)
    heading.id = `${id}-title`
    const header = el('header', 'lo-ws-header')
    const close = button('×', () => dialog.close(), 'lo-ws-icon', `Close ${title}`)
    close.title = `Close ${title}`
    header.append(heading, close)
    const body = el('div', 'lo-ws-body')
    const error = el('p', 'lo-ws-error')
    error.hidden = true
    error.setAttribute('role', 'alert')
    const footer = el('footer', 'lo-ws-footer')
    dialog.append(header, body, error, footer)
    const result: Panel = { dialog, body, footer, error, render: () => {} }
    // Anchored popovers grow as tags are created; keep their bottom edge inside the window.
    const keepInView = new ResizeObserver(() => {
      if (!dialog.style.top) return
      const box = dialog.getBoundingClientRect()
      if (box.bottom > innerHeight - 6) dialog.style.top = `${Math.max(6, innerHeight - 6 - box.height)}px`
    })
    keepInView.observe(dialog)
    dialog.addEventListener('close', () => { keepInView.disconnect(); panels.delete(result); dialog.remove() })
    // Light dismiss on the backdrop, matching the Library dialogs.
    let backdropDown = false
    const outside = (event: MouseEvent): boolean => {
      if (event.target !== dialog) return false
      const box = dialog.getBoundingClientRect()
      return event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom
    }
    dialog.addEventListener('pointerdown', event => { backdropDown = outside(event) })
    dialog.addEventListener('click', event => {
      if (backdropDown && outside(event)) dialog.close()
      backdropDown = false
    })
    return result
  }
  function present(target: Panel, focus?: HTMLElement | null, anchor?: HTMLElement): void {
    target.render()
    document.body.append(target.dialog)
    panels.add(target)
    target.dialog.showModal()
    if (anchor) place(target.dialog, anchor)
    focus?.focus()
  }
  async function attempt(target: Panel, command: TagCommand): Promise<boolean> {
    target.error.hidden = true
    try {
      await change(command)
      return true
    } catch (error) {
      target.error.textContent = errorText(error)
      target.error.hidden = false
      return false
    }
  }
  function form(target: Panel, label: string, submit: () => Promise<boolean>, cls = 'primary'): HTMLFormElement {
    const node = el('form', 'lo-ws-form')
    node.id = `${target.dialog.id}-form`
    const confirm = el('button', cls, label)
    confirm.type = 'submit'
    confirm.setAttribute('form', node.id)
    node.addEventListener('submit', event => {
      event.preventDefault()
      void submit().then(done => { if (done) target.dialog.close() })
    })
    target.footer.append(button('Cancel', () => target.dialog.close()), confirm)
    target.body.append(node)
    return node
  }

  function chips(ids: readonly string[] | undefined, limit = Infinity): HTMLElement {
    const registry = getState().tagRegistry
    const tags = itemTags(registry, ids)
    const box = el('span', 'tag-chips')
    box.hidden = !tags.length
    if (!tags.length) return box
    const labels = tags.map(tag => tagLabel(registry, tag))
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', `Tags: ${labels.join(', ')}`)
    box.append(...tags.slice(0, limit).map(tag => chip(registry, tag)))
    if (tags.length > limit) {
      const more = el('span', 'tag-chip tag-more', `+${tags.length - limit}`)
      more.title = labels.slice(limit).join(', ')
      box.append(more)
    }
    return box
  }

  function conditionChips(conditions: readonly TagCondition[], set: (next: TagCondition[]) => void): HTMLElement[] {
    const registry = getState().tagRegistry
    return conditions.map(condition => {
      const label = conditionLabel(registry, condition)
      const node = button(`${label} ×`, () => set(conditions.filter(item => !sameCondition(item, condition))), 'tag-chip tag-filter-chip', `Remove tag filter ${label}`)
      const tag = 'tagId' in condition && registry.tags.find(item => item.id === condition.tagId)
      const colour = tag ? tagColour(registry, tag) : 'namespaceId' in condition ? registry.namespaces.find(item => item.id === condition.namespaceId)?.colour : undefined
      if (colour) node.style.setProperty('--tag-colour', colour)
      return node
    })
  }

  function openPicker(target: TagTarget, anchor: HTMLElement, name: string): void {
    const picker = panel('tag-picker', `Tags for ${name}`, 'lo-ws-manage tag-popover')
    const search = el('input', 'lo-ws-search')
    search.type = 'search'
    search.maxLength = textLimit
    search.setAttribute('aria-label', 'Find or create a tag')
    search.placeholder = 'Find, or type namespace:value'
    const list = el('div', 'tag-options')
    const create = button('', () => void createFromSearch(), 'tag-create')
    const hint = el('p', 'lo-ws-muted', 'Use namespace:value, such as severity:high. Typing a new tag creates it.')
    picker.body.append(search, list, create, hint)
    picker.footer.append(button('Manage tags…', openManager), button('Done', () => picker.dialog.close(), 'primary'))
    const lookup = (text: string): { tag?: Tag; problem?: string } => {
      try { return { tag: findTagText(getState().tagRegistry, text) } } catch (error) { return { problem: errorText(error) } }
    }
    async function createFromSearch(): Promise<void> {
      const text = search.value.trim()
      if (!text) return
      const { tag, problem } = lookup(text)
      if (problem) return
      const held = taggedItem(getState(), target)?.tags ?? []
      const done = tag ? held.includes(tag.id) || await attempt(picker, { kind: 'apply', target, tagId: tag.id })
        : await attempt(picker, { kind: 'create', text, target })
      if (done) search.value = ''
      picker.render()
      search.focus()
    }
    picker.render = () => {
      const state = getState()
      const item = taggedItem(state, target)
      if (!item) { picker.dialog.close(); return }
      const registry = state.tagRegistry
      const held = item.tags ?? []
      const query = search.value.trim().toLowerCase()
      const focused = (document.activeElement as HTMLElement | null)?.dataset.tagId
      let restore: HTMLInputElement | undefined
      list.replaceChildren()
      for (const { namespace, tags } of groups(registry)) {
        const shown = tags.filter(tag => tagLabel(registry, tag).toLowerCase().includes(query))
        if (!shown.length) continue
        const group = el('div', 'tag-group')
        group.setAttribute('role', 'group')
        group.setAttribute('aria-label', namespace ? `${namespace.name}${namespace.exclusive ? ', one value' : ''}` : 'Plain tags')
        const caption = el('p', 'lo-ws-caption', namespace ? namespace.name : 'Plain tags')
        if (namespace?.exclusive) caption.append(el('span', 'tag-exclusive', ' · one value'))
        group.append(caption)
        for (const tag of shown) {
          const row = el('label', 'tag-option')
          const box = el('input')
          box.type = 'checkbox'
          box.checked = held.includes(tag.id)
          box.dataset.tagId = tag.id
          box.addEventListener('change', () => void attempt(picker, { kind: box.checked ? 'apply' : 'remove', target, tagId: tag.id }).then(() => picker.render()))
          row.append(box, chip(registry, tag))
          group.append(row)
          if (tag.id === focused) restore = box
        }
        list.append(group)
      }
      if (!list.children.length) list.append(el('p', 'lo-ws-muted', registry.tags.length ? 'No matching tags.' : 'No tags yet.'))
      const text = search.value.trim()
      const { tag, problem } = text ? lookup(text) : {}
      create.hidden = !text || !!tag
      create.disabled = !!problem
      create.textContent = problem ?? `Create “${text}”`
      restore?.focus()
    }
    search.addEventListener('input', () => picker.render())
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void createFromSearch() }
    })
    present(picker, search, anchor)
  }

  function openFilter(anchor: HTMLElement, title: string, get: () => readonly TagCondition[], set: (next: TagCondition[]) => void): void {
    const filter = panel('tag-filter', title, 'lo-ws-manage tag-popover')
    const list = el('div', 'tag-options')
    filter.body.append(el('p', 'lo-ws-muted', 'Shows items that have every selected tag.'), list)
    const clear = button('Clear', () => { set([]); filter.render() })
    filter.footer.append(clear, button('Done', () => filter.dialog.close(), 'primary'))
    filter.render = () => {
      const registry = getState().tagRegistry
      const current = get()
      const focused = (document.activeElement as HTMLElement | null)?.dataset.condition
      let restore: HTMLInputElement | undefined
      const option = (condition: TagCondition, content: HTMLElement): HTMLLabelElement => {
        const row = el('label', 'tag-option')
        const box = el('input')
        box.type = 'checkbox'
        box.checked = current.some(item => sameCondition(item, condition))
        box.dataset.condition = conditionKey(condition)
        if (box.dataset.condition === focused) restore = box
        box.addEventListener('change', () => {
          const others = get().filter(item => !sameCondition(item, condition))
          set(box.checked ? [...others, condition] : others)
          filter.render()
        })
        row.append(box, content)
        return row
      }
      list.replaceChildren()
      for (const { namespace, tags } of groups(registry)) {
        if (!namespace && !tags.length) continue
        const group = el('div', 'tag-group')
        group.setAttribute('role', 'group')
        group.setAttribute('aria-label', namespace?.name ?? 'Plain tags')
        group.append(el('p', 'lo-ws-caption', namespace?.name ?? 'Plain tags'))
        if (namespace) group.append(option({ namespaceId: namespace.id }, el('span', 'tag-any', `${namespace.name}: any`)))
        for (const tag of tags) group.append(option({ tagId: tag.id }, chip(registry, tag)))
        list.append(group)
      }
      if (!list.children.length) list.append(el('p', 'lo-ws-muted', 'No tags yet.'))
      clear.disabled = !current.length
      restore?.focus()
    }
    present(filter, undefined, anchor)
    filter.dialog.querySelector<HTMLElement>('input, footer button:last-child')?.focus()
  }

  function openManager(): void {
    const manager = panel('tag-manager', 'Tags', 'tag-manager')
    const toolbar = el('div', 'lo-ws-toolbar')
    toolbar.append(button('New tag…', () => tagForm()), button('New namespace…', () => namespaceForm()))
    const list = el('div', 'tag-manager-list')
    manager.body.append(
      el('p', 'lo-ws-muted', 'Tags are shared by every workspace. Renaming or deleting a tag here updates every finding, pane and workspace that uses it. Agents can read tag names but cannot change them.'),
      toolbar, list)
    manager.footer.append(button('Done', () => manager.dialog.close(), 'primary'))
    manager.render = () => {
      const state = getState()
      const registry = state.tagRegistry
      const count = (ids: ReadonlySet<string>) => uses(usageTotal(tagUsage(state, ids)))
      list.replaceChildren()
      for (const { namespace, tags } of groups(registry)) {
        if (!namespace && !tags.length) continue
        const section = el('section', 'tag-manager-group')
        section.setAttribute('aria-label', namespace ? `Namespace ${namespace.name}` : 'Plain tags')
        const head = el('div', 'tag-manager-row tag-manager-head')
        if (namespace) {
          const swatch = el('span', 'tag-swatch')
          if (namespace.colour) swatch.style.setProperty('--tag-colour', namespace.colour)
          const title = el('strong', 'tag-manager-name', namespace.name)
          head.append(swatch, title)
          if (namespace.exclusive) head.append(el('span', 'tag-badge', 'Exclusive'))
          head.append(el('small', 'lo-ws-muted', count(namespaceTagIds(registry, namespace.id))),
            button('Edit…', () => namespaceForm(namespace), '', `Edit namespace ${namespace.name}`),
            button('Delete…', () => confirmDelete({ namespace }), 'lo-ws-danger-text', `Delete namespace ${namespace.name}`))
        } else head.append(el('strong', 'tag-manager-name', 'Plain tags'))
        section.append(head)
        const values = el('div', 'tag-manager-values')
        for (const tag of tags) {
          const label = tagLabel(registry, tag)
          const row = el('div', 'tag-manager-row')
          row.append(chip(registry, tag), el('small', 'lo-ws-muted', count(new Set([tag.id]))),
            button('Edit…', () => tagForm(tag), '', `Edit tag ${label}`),
            button('Delete…', () => confirmDelete({ tag }), 'lo-ws-danger-text', `Delete tag ${label}`))
          values.append(row)
        }
        if (!tags.length) values.append(el('p', 'lo-ws-muted', 'No values yet.'))
        section.append(values)
        list.append(section)
      }
      if (!list.children.length) list.append(el('p', 'lo-ws-muted', 'No tags yet. Create one here, or type a new tag while tagging a finding, pane or workspace.'))
    }
    present(manager, toolbar.querySelector('button'))
  }

  function tagForm(tag?: Tag): void {
    const registry = getState().tagRegistry
    const label = tag && tagLabel(registry, tag)
    const namespace = tag?.namespaceId ? registry.namespaces.find(item => item.id === tag.namespaceId) : undefined
    const editor = panel('tag-edit', tag ? `Edit tag ${label}` : 'New tag', 'tag-form')
    const name = el('input')
    name.required = true
    name.maxLength = tag ? TAG_NAME_LIMIT : textLimit
    name.value = tag?.name ?? ''
    if (!tag) name.placeholder = 'flaky or severity:high'
    const colour = colourSelect(tag?.namespaceId || !tag ? 'Namespace colour or none' : 'No colour', tag?.colour)
    const detail = el('p', 'lo-ws-muted')
    const body = form(editor, tag ? 'Save' : 'Create tag', () => attempt(editor, tag
      ? { kind: 'editTag', id: tag.id, name: name.value, colour: chosenColour(colour) }
      : { kind: 'create', text: name.value, colour: chosenColour(colour) }))
    body.append(field(tag ? namespace ? `Value in ${namespace.name}` : 'Name' : 'Tag', name), field('Colour', colour), detail)
    editor.render = () => {
      const state = getState()
      if (tag && !state.tagRegistry.tags.some(item => item.id === tag.id)) { editor.dialog.close(); return }
      detail.textContent = tag
        ? `Renaming updates every item that uses it: ${usageText(tagUsage(state, new Set([tag.id])))}.`
        : 'Type namespace:value to put the tag in a namespace. A missing namespace is created, not exclusive.'
    }
    present(editor, name)
  }

  function namespaceForm(namespace?: TagNamespace): void {
    const editor = panel('tag-namespace-edit', namespace ? `Edit namespace ${namespace.name}` : 'New namespace', 'tag-form')
    const name = el('input')
    name.required = true
    name.maxLength = TAG_NAME_LIMIT
    name.value = namespace?.name ?? ''
    const colour = colourSelect('No colour', namespace?.colour)
    const exclusive = el('input')
    exclusive.type = 'checkbox'
    exclusive.checked = namespace?.exclusive ?? false
    const exclusiveField = el('label', 'lo-ws-check')
    exclusiveField.append(exclusive, el('span', '', 'Exclusive: an item can have only one value. Applying a value replaces the current one.'))
    const detail = el('p', 'lo-ws-muted')
    const body = form(editor, namespace ? 'Save' : 'Create namespace', () => attempt(editor, namespace
      ? { kind: 'editNamespace', id: namespace.id, name: name.value, exclusive: exclusive.checked, colour: chosenColour(colour) }
      : { kind: 'createNamespace', name: name.value, exclusive: exclusive.checked, colour: chosenColour(colour) }))
    body.append(field('Name', name), field('Colour', colour), exclusiveField, detail)
    editor.render = () => {
      const state = getState()
      if (!namespace) { detail.textContent = 'Values without their own colour use the namespace colour.'; return }
      if (!state.tagRegistry.namespaces.some(item => item.id === namespace.id)) { editor.dialog.close(); return }
      const ids = namespaceTagIds(state.tagRegistry, namespace.id)
      detail.textContent = `${ids.size} ${ids.size === 1 ? 'value' : 'values'}. Renaming updates every item that uses them: ${usageText(tagUsage(state, ids))}.`
    }
    present(editor, name)
  }

  function confirmDelete(subject: { tag: Tag } | { namespace: TagNamespace }): void {
    const registry = getState().tagRegistry
    const title = 'tag' in subject ? `Delete tag ${tagLabel(registry, subject.tag)}?` : `Delete namespace ${subject.namespace.name}?`
    const confirmation = panel('tag-delete', title, 'tag-form')
    const warning = el('p', 'lo-ws-warning')
    let total = 0
    form(confirmation, 'tag' in subject ? 'Delete tag' : 'Delete namespace', () => attempt(confirmation, 'tag' in subject
      ? { kind: 'deleteTag', id: subject.tag.id, uses: total }
      : { kind: 'deleteNamespace', id: subject.namespace.id, uses: total }), 'lo-ws-danger').append(warning)
    confirmation.render = () => {
      const state = getState()
      const current = state.tagRegistry
      if ('tag' in subject ? !current.tags.some(item => item.id === subject.tag.id) : !current.namespaces.some(item => item.id === subject.namespace.id)) {
        confirmation.dialog.close()
        return
      }
      const ids = 'tag' in subject ? new Set([subject.tag.id]) : namespaceTagIds(current, subject.namespace.id)
      const usage = tagUsage(state, ids)
      total = usageTotal(usage)
      if ('tag' in subject) {
        warning.textContent = `Removes ${tagLabel(current, subject.tag)} from ${usageText(usage)}. This can't be undone.`
      } else {
        const labels = itemTags(current, [...ids]).map(tag => tagLabel(current, tag))
        warning.textContent = `Deletes ${ids.size} ${ids.size === 1 ? 'tag' : 'tags'} in ${subject.namespace.name}${labels.length ? ` (${labels.join(', ')})` : ''} and removes ${ids.size === 1 ? 'it' : 'them'} from ${usageText(usage)}. This can't be undone.`
      }
    }
    present(confirmation, confirmation.footer.querySelector('button'))
  }

  return {
    chips, conditionChips, openPicker, openFilter, openManager,
    refresh: () => { for (const item of panels) item.render() }
  }
}
