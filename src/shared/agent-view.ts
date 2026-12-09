import { findingState } from './agent-findings'
import { isSensitive, sensitivePageUrl, snapshotPane } from './logic'
import type { AppState, Finding } from './model'
import { handoffLinks } from './links'
import { tagNames } from './tags'

const namesOrUndefined = (names: string[]) => names.length ? names : undefined

// This projection is also the input to search. Hidden capture fields cannot
// influence which queries match, and the capture filename is never exposed.
export function agentFinding(state: AppState, finding: Finding) {
  const sensitive = finding.kind === 'element' && (
    finding.screenshot.startsWith('skipped:') || isSensitive(finding.url, state.sensitivePaths))
  const base = {
    id: finding.id, workspaceId: finding.workspaceId, kind: finding.kind, note: finding.note,
    timestamp: finding.timestamp, state: findingState(finding),
    sentAt: finding.sentAt ?? finding.exportedAt, archivedAt: finding.archivedAt,
    takenBy: finding.takenBy, resolution: finding.resolution,
    // Reviewer tag names such as `severity:high`; agents can read them but not change them.
    tags: namesOrUndefined(tagNames(state.tagRegistry, finding.tags)),
    // Reviewer links (URL, label, recognised short label); read only for agents, like tags.
    links: handoffLinks(finding.links)
  }
  if (sensitive) return { ...base, screenshot: 'skipped: sensitive path' as const }
  const owner = state.workspaces.find(item => item.id === finding.workspaceId)
  const pane = owner?.panes.find(item => item.id === finding.paneId)
  const snapshot = owner && pane ? snapshotPane(owner, pane) : finding.paneSnapshot
  const context = { ...base, paneId: finding.paneId, role: snapshot?.label ?? finding.role,
    paneContext: snapshot?.context, sessionName: snapshot?.sessionName,
    paneTags: namesOrUndefined(tagNames(state.tagRegistry, pane?.tags)) }
  if (finding.kind === 'general') return context
  return {
    ...context, url: sensitivePageUrl(finding.url), selector: finding.selector, tag: finding.tag,
    screenshot: 'available' as const
  }
}