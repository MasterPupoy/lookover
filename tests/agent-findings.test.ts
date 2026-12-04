import { expect, test } from 'bun:test'
import { changeFinding, findingActivity, findingStage, recordFindingChanges, saveReviewerNote } from '../src/shared/agent-findings'
import { agentFinding } from '../src/shared/agent-view'
import type { FindingActor } from '../src/shared/agent-types'
import { initialState } from '../src/shared/logic'
import type { ElementFinding, GeneralFinding } from '../src/shared/model'
import { stateSchema } from '../src/shared/schema'

const at = '2026-12-04T05:00:00.000Z'
const owner = { id: '747e9dda-53ad-47dc-be44-c399575299ff', name: 'Review Agent', program: 'Example MCP' }
const agent: FindingActor = { kind: 'agent', agent: owner }
const reviewer: FindingActor = { kind: 'reviewer' }
const general: GeneralFinding = {
  id: 'f84f288c-dc2f-4d55-b6af-818a7c523705', kind: 'general', note: 'Reviewer note', workspaceId: 'my-workspace', timestamp: at
}
const withFinding = { ...initialState(), findings: [general] }
const update = changeFinding

test('reading sends a finding and management appends actor and before/after without changing the note', () => {
  const sent = update(general, { action: 'read' }, agent, at, 1)
  const taken = update(sent, { action: 'take' }, agent, at, 2)
  const other: FindingActor = { kind: 'agent', agent: { ...owner, id: general.id } }
  expect(() => update(taken, { action: 'take' }, other, at, 3)).toThrow()
  expect(() => update(taken, { action: 'release' }, other, at, 3)).toThrow()
  const resolved = update(taken, { action: 'resolve', reply: 'Done', link: 'https://app.example.test/issues/2' }, agent, at, 3)
  const archived = update(resolved, { action: 'archive' }, agent, at, 4)
  expect(() => update(archived, { action: 'restore' }, agent, at, 5)).toThrow()
  const restored = update(archived, { action: 'restore' }, reviewer, at, 5)
  const reopened = update(restored, { action: 'reopen' }, reviewer, at, 6)
  expect(findingStage(reopened)).toBe('sent')
  expect(reopened.note).toBe(general.note)
  expect(reopened.history?.map(({ action, after, actor }) => [action, after, actor.kind])).toEqual([
    ['read', { stage: 'sent', archived: false }, 'agent'], ['take', { stage: 'taken', archived: false }, 'agent'],
    ['resolve', { stage: 'resolved', archived: false }, 'agent'], ['archive', { stage: 'resolved', archived: true }, 'agent'],
    ['restore', { stage: 'resolved', archived: false }, 'reviewer'], ['reopen', { stage: 'sent', archived: false }, 'reviewer']
  ])
  expect(reopened.history?.[2]).toMatchObject({ before: { stage: 'taken', archived: false }, at, actor: agent, reply: 'Done', link: 'https://app.example.test/issues/2' })
  expect(general.history).toBeUndefined()
  expect(taken.history?.length).toBe(2)
})

test('reviewer conflict choice keeps the draft and reopens only the acknowledged resolution', () => {
  const ids = new Set([general.id])
  const sent = recordFindingChanges(withFinding, ids, { action: 'read' }, agent, at)
  const taken = recordFindingChanges(sent, ids, { action: 'take' }, agent, at)
  const resolved = recordFindingChanges(taken, ids, { action: 'resolve', reply: 'Done' }, agent, at)
  const readAgain = recordFindingChanges(resolved, ids, { action: 'read' }, agent, at)
  const finding = readAgain.findings[0]
  expect(() => saveReviewerNote(readAgain, finding, 'my draft', { sequence: 2, action: 'keep' }, at)).toThrow('while you were editing')
  const changed = saveReviewerNote(readAgain, finding, 'my draft', { sequence: 3, action: 'keep' }, at)
  expect(changed.findings[0]).toMatchObject({ note: 'my draft', resolution: { reply: 'Done' } })
  expect(() => saveReviewerNote(readAgain, finding, 'my draft', { sequence: 4, action: 'reopen' }, at)).toThrow()
  const reopened = saveReviewerNote(readAgain, finding, 'my draft', { sequence: 3, action: 'reopen' }, at)
  expect(findingStage(reopened.findings[0])).toBe('sent')
  expect(reopened.findings[0].note).toBe('my draft')
  expect(findingActivity(reopened.findings, 2, 2)).toMatchObject({ events: [{ sequence: 3 }, { sequence: 4 }], cursor: 4 })
  expect(findingActivity(reopened.findings, 4, 2)).toMatchObject({ events: [{ sequence: 5, actor: reviewer, action: 'reopen' }], cursor: 5 })
})

test('legacy sent timestamps migrate without inventing audit events; new histories round-trip', () => {
  const migrated = stateSchema.parse({ ...withFinding, findings: [general, { ...general, id: owner.id, exportedAt: at }] })
  expect(migrated.findings.map(findingStage)).toEqual(['unsent', 'sent'])
  expect(migrated.findings[1].sentAt).toBe(at)
  expect(migrated.findings.map(item => item.history)).toEqual([undefined, undefined])
  const next = recordFindingChanges(migrated, new Set([general.id]), { action: 'read' }, agent, at)
  expect(stateSchema.parse(JSON.parse(JSON.stringify(next)))).toEqual(next)
  expect(() => stateSchema.parse({ ...next, activityCursor: 0 })).toThrow()
})

test('agent projection never exposes raw capture fields, local paths, or sensitive pane context', () => {
  const finding: ElementFinding = {
    ...general, kind: 'element', paneId: 'admin', role: 'Admin',
    url: 'https://app.example.test/request?filter=synthetic#details', title: 'Site title', selector: '#approve', tag: 'button',
    text: 'Captured site text', attrs: { href: '/site-attribute' }, bbox: { x: 0, y: 0, width: 2, height: 2 },
    viewport: { width: 500, height: 500 }, screenshot: `${general.id}.png`, agentSafeScreenshot: true,
    paneSnapshot: { id: 'admin', label: 'Admin', context: 'Test context' }
  }
  const record = agentFinding(withFinding, finding)
  expect(record).toMatchObject({ screenshot: 'available', url: 'https://app.example.test/request', paneContext: 'Test context' })
  for (const field of ['title', 'text', 'attrs', 'bbox', 'viewport', 'agentSafeScreenshot']) expect(record).not.toHaveProperty(field)
  const sensitive = agentFinding(withFinding, { ...finding, url: 'https://app.example.test/login?secret=synthetic' })
  expect(sensitive).toMatchObject({ screenshot: 'skipped: sensitive path', note: general.note })
  for (const field of ['url', 'selector', 'paneId', 'paneContext', 'role']) expect(sensitive).not.toHaveProperty(field)
  expect(agentFinding(withFinding, { ...finding, agentSafeScreenshot: undefined })).toMatchObject({ screenshot: 'not shared: legacy capture' })
})
