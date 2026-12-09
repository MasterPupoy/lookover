import { findingState } from './agent-findings'
import { isSensitive, sensitivePageUrl, snapshotPane } from './logic'
import type { AppState, Finding } from './model'

// This projection is also the input to search. Hidden capture fields cannot
// influence which queries match, and the capture filename is never exposed.
export function agentFinding(state: AppState, finding: Finding) {
  const sensitive = finding.kind === 'element' && (
    finding.screenshot.startsWith('skipped:') || isSensitive(finding.url, state.sensitivePaths))
  const base = {
    id: finding.id, workspaceId: finding.workspaceId, kind: finding.kind, note: finding.note,
    timestamp: finding.timestamp, state: findingState(finding),
    sentAt: finding.sentAt ?? finding.exportedAt, archivedAt: finding.archivedAt,
    takenBy: finding.takenBy, resolution: finding.resolution
  }
  if (sensitive) return { ...base, screenshot: 'skipped: sensitive path' as const }
  const owner = state.workspaces.find(item => item.id === finding.workspaceId)
  const pane = owner?.panes.find(item => item.id === finding.paneId)
  const snapshot = owner && pane ? snapshotPane(owner, pane) : finding.paneSnapshot
  const context = { ...base, paneId: finding.paneId, role: snapshot?.label ?? finding.role,
    paneContext: snapshot?.context, sessionName: snapshot?.sessionName }
  if (finding.kind === 'general') return context
  return {
    ...context, url: sensitivePageUrl(finding.url), selector: finding.selector, tag: finding.tag,
    screenshot: 'available' as const
  }
}