import { z } from 'zod'
import { nextRoleColour, pageUrl, redactSensitiveFinding } from './logic'
import { roleColours } from './model'

const url = z.string().max(8192).transform(value => pageUrl(value))
const paneId = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/)
export const panesSchema = z.array(z.object({
  id: paneId,
  label: z.string().max(120).transform(value => value.trim() || 'Unlabelled'),
  startUrl: url,
  colour: z.enum(roleColours).optional(),
  session: paneId.optional(),
  hidden: z.boolean().default(false),
  width: z.union([z.literal('fill'), z.number().int().min(240).max(3840)]).default('fill'),
  context: z.string().max(20000).default('')
}).transform(pane => ({ ...pane, session: pane.session ?? pane.id })))
  .max(16).refine(panes => new Set(panes.map(pane => pane.id)).size === panes.length, 'Duplicate pane IDs.')
  .transform(panes => {
    const used = panes.flatMap(pane => pane.colour ? [pane.colour] : [])
    return panes.map(pane => {
      const colour = pane.colour ?? nextRoleColour(used)
      if (!pane.colour) used.push(colour)
      return { ...pane, colour }
    })
  })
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
  paneSnapshot: z.object({ id: paneId, label: z.string().max(120), context: z.string().max(20000) }).optional()
}
export const elementFindingSchema = selectionSchema.extend({
  ...findingBase, kind: z.literal('element').default('element'),
  paneId, role: z.string().max(120),
  screenshot: z.string().regex(/^(?:[a-f0-9-]{36}\.png|skipped: sensitive path)$/)
}).transform(redactSensitiveFinding)
export const generalFindingSchema = z.object({
  ...findingBase, kind: z.literal('general'), paneId: paneId.optional(), role: z.string().max(120).optional()
}).strict()
export const chromeSchema = z.object({
  sidebarHidden: z.boolean().default(false),
  topBarHidden: z.boolean().default(false),
  toolbarsHidden: z.boolean().default(false),
  zen: z.boolean().default(false)
})
export const layoutSchema = z.enum(['columns', 'grid', 'focus'])
export const focusPaneIdSchema = paneId.nullable()
export const stateSchema = z.object({
  revision: z.number().int().nonnegative().default(0),
  panes: panesSchema,
  findings: z.array(z.union([elementFindingSchema, generalFindingSchema])),
  sensitivePaths: pathsSchema, lastExport: z.string().nullable(),
  chrome: chromeSchema.default({ sidebarHidden: false, topBarHidden: false, toolbarsHidden: false, zen: false }),
  layout: layoutSchema.default('columns'),
  focusPaneId: focusPaneIdSchema.default(null)
}).transform(state => ({
  ...state,
  findings: state.findings.map(finding => {
    if (!finding.paneId || finding.paneSnapshot) return finding
    const pane = state.panes.find(pane => pane.id === finding.paneId)
    return {
      ...finding,
      paneSnapshot: {
        id: finding.paneId, label: pane?.label ?? finding.role ?? 'Removed pane', context: pane?.context ?? ''
      }
    }
  })
}))
