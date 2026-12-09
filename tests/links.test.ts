import { describe, expect, test } from 'bun:test'
import { agentFinding } from '../src/shared/agent-view'
import { DEFAULT_WORKSPACE_ID, storedState } from '../src/shared/library'
import { applyLinkCommand, LINK_LIMIT, linkDisplay, linkUrl, shortLinkLabel } from '../src/shared/links'
import { initialState, prepareExport, renderMarkdown } from '../src/shared/logic'
import type { AppState, ElementFinding, GeneralFinding, LinkCommand } from '../src/shared/model'
import { linkCommandSchema, stateSchema } from '../src/shared/schema'

const first = '6f1d3c55-87a4-4f0e-9a43-6f7f0b1d2a01'
const second = '6f1d3c55-87a4-4f0e-9a43-6f7f0b1d2a02'
const pr = 'https://github.com/example-org/example-app/pull/12'
const issue = 'https://linear.app/example/issue/ABC-123/fix-checkout-total'
const note: GeneralFinding = { kind: 'general', id: first, workspaceId: DEFAULT_WORKSPACE_ID, note: 'Total is wrong', timestamp: '2026-12-09T00:00:00.000Z' }
const element: ElementFinding = {
  kind: 'element', id: second, workspaceId: DEFAULT_WORKSPACE_ID, paneId: 'admin', role: 'Admin', note: 'Hidden balance',
  timestamp: '2026-12-09T00:00:00.000Z', url: 'https://app.example.test/account', title: 'Account', selector: '#balance', tag: 'span',
  text: 'Balance', bbox: { x: 0, y: 0, width: 10, height: 10 }, viewport: { width: 800, height: 600 }, screenshot: 'skipped: sensitive path'
}

function runner() {
  let count = 0
  const id = () => `link-${++count}`
  return (state: AppState, ...commands: LinkCommand[]) =>
    commands.reduce((next, command) => applyLinkCommand(next, linkCommandSchema.parse(command), id), state)
}
const fixture = (): AppState => ({ ...initialState(), findings: [note, element] })
const add = (url: string, label?: string, findingId = first): LinkCommand => ({ kind: 'add', findingId, url, ...(label === undefined ? {} : { label }) })

describe('link URLs', () => {
  test('accepts HTTP(S) and stores the normalised URL', () => {
    expect(linkUrl(`  ${pr}  `)).toBe(pr)
    expect(linkUrl('HTTPS://Docs.Example.test')).toBe('https://docs.example.test/')
    expect(linkUrl('http://docs.example.test/a b')).toBe('http://docs.example.test/a%20b')
  })

  test('refuses other schemes, credentials, junk and over-long URLs with a clear message', () => {
    for (const value of ['javascript:alert(1)', 'file:///tmp/x', 'mailto:someone@example.test', 'ftp://files.example.test/x'])
      expect(() => linkUrl(value)).toThrow('Links must start with https:// or http://.')
    expect(() => linkUrl('https://reviewer:secret@app.example.test/')).toThrow('Remove the username or password')
    expect(() => linkUrl('https://reviewer@app.example.test/')).toThrow('Remove the username or password')
    expect(() => linkUrl('app.example.test/page')).toThrow('Enter a full link')
    expect(() => linkUrl('   ')).toThrow('Enter a link URL.')
    const atLimit = `https://app.example.test/${'a'.repeat(2048 - 25)}`
    expect(linkUrl(atLimit)).toHaveLength(2048)
    expect(() => linkUrl(`${atLimit}a`)).toThrow('at most 2048 characters')
    // Normalisation can lengthen a URL past the limit; the stored form is what counts.
    expect(() => linkUrl(`https://app.example.test/${'a '.repeat(700)}a`)).toThrow('at most 2048 characters')
  })
})

describe('recognised short labels', () => {
  test('GitHub issues and pull requests on github.com, ignoring the rest of the URL', () => {
    expect(shortLinkLabel(pr)).toBe('example-org/example-app#12')
    expect(shortLinkLabel('https://github.com/example-org/example-app/issues/7')).toBe('example-org/example-app#7')
    expect(shortLinkLabel('https://github.com/example-org/example.app/pull/12/files?diff=split#r1')).toBe('example-org/example.app#12')
    expect(shortLinkLabel('https://github.com/example-org/example-app/issues/7#issuecomment-1')).toBe('example-org/example-app#7')
  })

  test('Linear issues', () => {
    expect(shortLinkLabel(issue)).toBe('ABC-123')
    expect(shortLinkLabel('https://linear.app/example/issue/abc-9')).toBe('ABC-9')
  })

  test('near misses are not recognised', () => {
    for (const url of [
      'https://github.com/example-org',
      'https://github.com/example-org/example-app',
      'https://github.com/example-org/example-app/pull',
      'https://github.com/example-org/example-app/pull/new',
      'https://github.com/example-org/example-app/pulls/12',
      'https://github.example-corp.test/example-org/example-app/pull/12',
      'https://github.com.example.test/example-org/example-app/pull/12',
      'https://gist.github.com/example-org/example-app/pull/12',
      'https://linear.app/example/issue',
      'https://linear.app/example/project/ABC-123',
      'https://linear.app/example/issue/123',
      'https://linear.example.test/example/issue/ABC-123',
      'not a url'
    ]) expect(shortLinkLabel(url)).toBeUndefined()
  })

  test('chips show the label, else the short label, else host and a shortened path', () => {
    expect(linkDisplay({ url: pr, label: 'Fix PR' })).toBe('Fix PR')
    expect(linkDisplay({ url: issue })).toBe('ABC-123')
    expect(linkDisplay({ url: 'https://www.docs.example.test/' })).toBe('docs.example.test')
    expect(linkDisplay({ url: 'https://docs.example.test/guides/setup' })).toBe('docs.example.test/guides/setup')
    expect(linkDisplay({ url: 'https://docs.example.test/guides/checkout/totals/rounding?x=1' })).toBe('docs.example.test/guides/…/rounding')
    expect(linkDisplay({ url: `https://docs.example.test/${'a'.repeat(80)}` })).toHaveLength(48)
  })
})

describe('adding and removing links', () => {
  test('adds with a cleaned label, refuses duplicates and the 21st link, and removes', () => {
    const run = runner()
    const state = run(fixture(), add(pr, '  Fix \n PR  '), add(issue, '   '))
    expect(state.findings[0].links).toEqual([{ id: 'link-1', url: pr, label: 'Fix PR' }, { id: 'link-2', url: issue }])
    expect(() => run(state, add(`${pr}`))).toThrow('This finding already has that link.')
    expect(() => run(state, add('https://docs.example.test/', 'x'.repeat(121)))).toThrow('at most 120 characters')
    expect(() => run(state, add('https://reviewer:secret@docs.example.test/'))).toThrow('Remove the username or password')
    expect(() => run(state, add(pr, undefined, '6f1d3c55-87a4-4f0e-9a43-6f7f0b1d2a09'))).toThrow('That finding no longer exists.')
    const full = run(fixture(), ...Array.from({ length: LINK_LIMIT }, (_, index) => add(`https://docs.example.test/${index}`)))
    expect(full.findings[0].links).toHaveLength(LINK_LIMIT)
    expect(() => run(full, add('https://docs.example.test/extra'))).toThrow(`up to ${LINK_LIMIT} links`)
    const removed = run(state, { kind: 'remove', findingId: first, linkId: 'link-1' })
    expect(removed.findings[0].links).toEqual([{ id: 'link-2', url: issue }])
    // Removing a link that is already gone changes nothing; removing the last one drops the field.
    expect(run(removed, { kind: 'remove', findingId: first, linkId: 'link-1' })).toBe(removed)
    expect('links' in run(removed, { kind: 'remove', findingId: first, linkId: 'link-2' }).findings[0]).toBe(false)
  })

  test('link changes add no finding history', () => {
    const state = runner()(fixture(), add(pr))
    expect(state.findings[0].history).toBeUndefined()
  })
})

describe('stored state', () => {
  test('old state loads with no links, and linked state round-trips', () => {
    const { tagRegistry: _registry, panes: _panes, tiling: _tiling, liveWorkspaceIds: _live, ...old } = initialState()
    const loaded = stateSchema.parse(JSON.parse(JSON.stringify({ ...old, findings: [note] })))
    expect(loaded.findings[0].links).toBeUndefined()
    const state = runner()({ ...initialState(), findings: [note] }, add(pr, 'Fix PR'))
    const disk = JSON.parse(JSON.stringify(storedState(state)))
    expect(stateSchema.parse(disk)).toEqual(state)
  })

  test('invalid stored links are refused', () => {
    const state = runner()({ ...initialState(), findings: [note] }, add(pr), add(issue))
    const disk = JSON.parse(JSON.stringify(storedState(state)))
    const withLinks = (links: unknown) => ({ ...disk, findings: [{ ...disk.findings[0], links }] })
    for (const invalid of [
      withLinks([]),
      withLinks([{ id: 'link-1', url: 'javascript:alert(1)' }]),
      withLinks([{ id: 'link-1', url: 'https://reviewer:secret@docs.example.test/' }]),
      withLinks([{ id: 'link-1', url: pr, label: '' }]),
      withLinks([{ id: 'link-1', url: pr }, { id: 'link-1', url: issue }]),
      withLinks(Array.from({ length: LINK_LIMIT + 1 }, (_, index) => ({ id: `link-${index}`, url: `https://docs.example.test/${index}` })))
    ]) expect(stateSchema.safeParse(invalid).success).toBe(false)
  })
})

describe('hand-off', () => {
  test('exports, copies and agent reads carry the URL, label and short label without link IDs', () => {
    const run = runner()
    const state = run(fixture(), add(pr, 'Fix PR'), add(issue), add('https://docs.example.test/guide', 'Guide `x`'), add(pr, undefined, second))
    const prepared = prepareExport(state.findings, state.workspaces, state.tagRegistry)
    expect(prepared.findings[0].links).toEqual([
      { url: pr, label: 'Fix PR', shortLabel: 'example-org/example-app#12' },
      { url: issue, shortLabel: 'ABC-123' },
      { url: 'https://docs.example.test/guide', label: 'Guide `x`' }
    ])
    // Reviewer links are kept on sensitive findings, like the note.
    expect(prepared.findings[1].links).toEqual([{ url: pr, shortLabel: 'example-org/example-app#12' }])
    const markdown = renderMarkdown(prepared.findings, '2026-12-09T00:00:00.000Z')
    expect(markdown).toContain(`Links:\n- Fix PR (example-org/example-app#12): ${pr}\n- ABC-123: ${issue}\n- Guide \\\`x\\\`: https://docs.example.test/guide\n`)
    expect(markdown).not.toContain('link-1')
    expect(agentFinding(state, state.findings[0]).links).toEqual(prepared.findings[0].links)
    expect(agentFinding(state, state.findings[1])).toMatchObject({ screenshot: 'skipped: sensitive path', links: prepared.findings[1].links })
    expect(agentFinding(fixture(), note).links).toBeUndefined()
  })
})
