import type { AppState, Finding, FindingLink, HandoffLink, LinkCommand } from './model'

export const LINK_LIMIT = 20
export const LINK_URL_LIMIT = 2048
export const LINK_LABEL_LIMIT = 120

/** Normalises a reviewer link URL, or throws a message the reviewer can act on. */
export function linkUrl(value: string): string {
  const text = value.trim()
  if (!text) throw new Error('Enter a link URL.')
  if (text.length > LINK_URL_LIMIT) throw new Error(`Use a link of at most ${LINK_URL_LIMIT} characters.`)
  let url: URL
  try { url = new URL(text) } catch { throw new Error('Enter a full link starting with https:// or http://.') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Links must start with https:// or http://.')
  if (url.username || url.password) throw new Error('Remove the username or password from the link. Lookover does not keep credentials in URLs.')
  if (url.href.length > LINK_URL_LIMIT) throw new Error(`Use a link of at most ${LINK_URL_LIMIT} characters.`)
  return url.href
}

/** Collapses whitespace and control characters; an empty label means none. */
export function linkLabel(value: string | undefined): string | undefined {
  const label = value?.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  if (!label) return undefined
  if (label.length > LINK_LABEL_LIMIT) throw new Error(`Use a label of at most ${LINK_LABEL_LIMIT} characters.`)
  return label
}

export function linkProblem(link: { url: string; label?: string }): string | undefined {
  try {
    if (linkUrl(link.url) !== link.url) return 'Stored link URL is not normalised.'
    if (link.label !== undefined && linkLabel(link.label) !== link.label) return 'Stored link label is not normalised.'
  } catch (error) { return (error as Error).message }
}

/**
 * Short label recognised from the URL alone, without network access:
 * github.com issues and pull requests as `owner/repo#123`, Linear issues as `KEY-123`.
 */
export function shortLinkLabel(value: string): string | undefined {
  let url: URL
  try { url = new URL(value) } catch { return undefined }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  const parts = url.pathname.split('/').slice(1)
  if (url.hostname === 'github.com') {
    const [owner, repo, kind, number] = parts
    if (/^[A-Za-z0-9-]+$/.test(owner ?? '') && /^[A-Za-z0-9._-]+$/.test(repo ?? '') &&
        (kind === 'issues' || kind === 'pull') && /^[1-9][0-9]*$/.test(number ?? ''))
      return `${owner}/${repo}#${number}`
  }
  if (url.hostname === 'linear.app') {
    const [workspace, kind, key] = parts
    if (/^[A-Za-z0-9_-]+$/.test(workspace ?? '') && kind === 'issue' && /^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/.test(key ?? ''))
      return key.toUpperCase()
  }
}

const DISPLAY_LIMIT = 48

function hostAndPath(value: string): string {
  const url = new URL(value)
  const host = url.host.replace(/^www\./, '')
  const parts = url.pathname.split('/').filter(Boolean)
  const path = parts.length > 2 ? `/${parts[0]}/…/${parts.at(-1)}` : parts.length ? `/${parts.join('/')}` : ''
  const text = host + path
  return text.length > DISPLAY_LIMIT ? `${text.slice(0, DISPLAY_LIMIT - 1)}…` : text
}

/** Chip text: the reviewer's label, else the recognised short label, else host and a shortened path. */
export function linkDisplay(link: { url: string; label?: string }): string {
  return link.label ?? shortLinkLabel(link.url) ?? hostAndPath(link.url)
}

/** Links for hand-offs and agent reads: no IDs, with the recognised short label when there is one. */
export function handoffLinks(links: readonly FindingLink[] | undefined): HandoffLink[] | undefined {
  if (!links?.length) return undefined
  return links.map(({ url, label }) => {
    const shortLabel = shortLinkLabel(url)
    return { url, ...(label ? { label } : {}), ...(shortLabel ? { shortLabel } : {}) }
  })
}

function withLinks<F extends Finding>(finding: F, links: FindingLink[]): F {
  const { links: _links, ...rest } = finding
  return (links.length ? { ...rest, links } : rest) as F
}

/**
 * Applies one reviewer link change. Returns the same state object when nothing changes.
 * Link changes add no finding history, like tag and note edits.
 */
export function applyLinkCommand(state: AppState, command: LinkCommand, id: () => string): AppState {
  const finding = state.findings.find(item => item.id === command.findingId)
  if (!finding) throw new Error('That finding no longer exists.')
  const links = finding.links ?? []
  let next: FindingLink[]
  if (command.kind === 'add') {
    const url = linkUrl(command.url)
    const label = linkLabel(command.label)
    if (links.length >= LINK_LIMIT) throw new Error(`A finding can have up to ${LINK_LIMIT} links. Remove one first.`)
    if (links.some(link => link.url === url)) throw new Error('This finding already has that link.')
    next = [...links, { id: id(), url, ...(label ? { label } : {}) }]
  } else {
    if (!links.some(link => link.id === command.linkId)) return state
    next = links.filter(link => link.id !== command.linkId)
  }
  return { ...state, findings: state.findings.map(item => item === finding ? withLinks(item, next) : item) }
}
