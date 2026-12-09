import { z } from 'zod'
import { pageUrl } from './logic'

export const pageUrlSchema = z.string().max(8192).transform((value, ctx) => {
  try { return pageUrl(value) } catch {
    ctx.addIssue({ code: 'custom', message: 'Use an HTTP(S) URL without embedded credentials.' })
    return z.NEVER
  }
})

const coordinate = z.number().finite().min(-1e7).max(1e7)
export const elementSchema = z.object({
  selector: z.string().max(8192), tag: z.string().max(100), text: z.string().max(2000).optional(),
  attrs: z.object({
    id: z.string().max(2000).optional(), 'data-testid': z.string().max(2000).optional(),
    'aria-label': z.string().max(2000).optional(), name: z.string().max(2000).optional(),
    role: z.string().max(2000).optional(), href: z.string().max(2000).optional()
  }).optional(),
  bbox: z.object({ x: coordinate, y: coordinate, width: coordinate.nonnegative(), height: coordinate.nonnegative() }),
  viewport: z.object({ width: coordinate.nonnegative(), height: coordinate.nonnegative() })
})

export const pathsSchema = z.array(z.string().max(500).transform(value => value.trim())).max(100).transform(paths => paths.filter(Boolean))
export const locateRequestSchema = z.strictObject({
  id: z.uuid(), url: pageUrlSchema, element: elementSchema.strict(), sensitivePaths: pathsSchema
})
export const locateResultSchema = z.strictObject({
  id: z.uuid(), match: z.enum(['exact', 'text-changed', 'likely', 'not-found', 'wrong-page', 'busy']), sensitive: z.boolean()
})
