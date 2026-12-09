import { linkDisplay } from '../../shared/links'
import type { AppState, Finding, FindingLink, FindingLinkAction, LinkCommand, ReviewAPI } from '../../shared/model'
import './links.css'

// Every reviewer link change goes through `change` (main's review:links), which applies the shared rules.
interface LinkUIOptions {
  api: ReviewAPI
  act(action: () => Promise<void>): void
  status(message: string, error?: boolean): void
  button(label: string, action: () => void, title?: string): HTMLButtonElement
  change(command: LinkCommand): Promise<AppState>
  closeMenus(): void
  positionMenu(menu: HTMLElement, anchor: HTMLElement): void
  label(finding: Finding): string
  /** Why the finding's pane session cannot open a link now, or undefined when it can. */
  paneUnavailable(finding: Finding): string | undefined
  openInPane(finding: Finding, link: FindingLink): void
  agentChip(finding: Finding): HTMLElement | undefined
}

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : 'The link change failed.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

export function createLinkUI(opts: LinkUIOptions): { row(finding: Finding): HTMLElement | undefined; openAdd(finding: Finding): void } {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const dialog = $<HTMLDialogElement>('link-dialog')
  const url = $<HTMLInputElement>('link-url')
  const label = $<HTMLInputElement>('link-label')
  const error = $('link-error')
  const submit = dialog.querySelector<HTMLButtonElement>('button.primary')!
  const menu = $('link-menu')
  let adding: string | undefined

  function openAdd(finding: Finding): void {
    opts.closeMenus()
    adding = finding.id
    url.value = label.value = ''
    error.hidden = true
    $('link-dialog-target').textContent = opts.label(finding)
    dialog.showModal()
    url.focus()
  }
  $('link-form').addEventListener('submit', event => {
    event.preventDefault()
    if (!adding || submit.disabled) return
    submit.disabled = true
    error.hidden = true
    opts.change({ kind: 'add', findingId: adding, url: url.value, ...(label.value.trim() ? { label: label.value } : {}) })
      .then(() => { dialog.close(); opts.status('Link added.') }, cause => {
        error.textContent = errorText(cause)
        error.hidden = false
      })
      .finally(() => { submit.disabled = false })
  })
  dialog.addEventListener('close', () => { adding = undefined })

  function use(finding: Finding, link: FindingLink, action: FindingLinkAction): void {
    opts.closeMenus()
    opts.act(async () => {
      await opts.api.useFindingLink(finding.id, link.id, action)
      opts.status(action === 'open' ? `Opened ${linkDisplay(link)} in your browser.` : 'Link copied.')
    })
  }

  function showMenu(finding: Finding, link: FindingLink, anchor: HTMLElement): void {
    opts.closeMenus()
    const unavailable = opts.paneUnavailable(finding)
    const inPane = opts.button('Open in new pane', () => { opts.closeMenus(); opts.openInPane(finding, link) })
    const items: HTMLElement[] = [opts.button('Open in system browser', () => use(finding, link, 'open')), inPane]
    if (unavailable) {
      inPane.disabled = true
      inPane.setAttribute('aria-description', unavailable)
      const reason = document.createElement('p')
      reason.className = 'hint link-menu-reason'
      reason.textContent = unavailable
      items.push(reason)
    }
    items.push(opts.button('Copy link', () => use(finding, link, 'copy')))
    menu.setAttribute('aria-label', `Link ${linkDisplay(link)}`)
    // A modal such as the Navigator makes everything outside it inert, so the menu joins the anchor's dialog.
    const host = anchor.closest('dialog') ?? document.body
    if (menu.parentElement !== host) host.append(menu)
    menu.replaceChildren(...items)
    opts.positionMenu(menu, anchor)
    menu.showPopover()
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }

  function row(finding: Finding): HTMLElement | undefined {
    const agent = opts.agentChip(finding)
    if (!finding.links?.length && !agent) return undefined
    const list = document.createElement('div')
    list.className = 'finding-links'
    list.setAttribute('role', 'group')
    list.setAttribute('aria-label', 'Links')
    for (const link of finding.links ?? []) {
      const display = linkDisplay(link)
      const chip = document.createElement('span')
      chip.className = 'link-chip'
      const open = opts.button(display, () => use(finding, link, 'open'))
      open.className = 'link-open'
      open.title = link.url
      open.addEventListener('contextmenu', event => {
        event.preventDefault()
        showMenu(finding, link, open)
      })
      const remove = opts.button('×', () => {
        opts.change({ kind: 'remove', findingId: finding.id, linkId: link.id })
          .then(() => opts.status(`Removed link ${display}.`), cause => opts.status(errorText(cause), true))
      }, `Remove link ${display}`)
      remove.className = 'link-remove'
      remove.title = 'Remove link'
      chip.append(open, remove)
      list.append(chip)
    }
    if (agent) list.append(agent)
    return list
  }

  return { row, openAdd }
}
