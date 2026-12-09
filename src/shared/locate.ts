import type { Selection } from './model'

export const identifyingAttributes = ['id', 'data-testid', 'aria-label', 'name', 'role', 'href'] as const
export const locateCandidateLimit = 500

type Candidate = Pick<Selection, 'text' | 'attrs' | 'bbox'>
type Signature = Candidate & Pick<Selection, 'viewport'>

export function sameLocatePage(a: string, b: string): boolean {
  const first = new URL(a)
  const second = new URL(b)
  return first.origin === second.origin && first.pathname === second.pathname && first.search === second.search
}

function normalize(text?: string): string {
  return text?.trim().toLowerCase().replace(/\s+/g, ' ') ?? ''
}

function textSimilarity(saved: string, words: ReadonlySet<string>, text?: string): number {
  const current = normalize(text)
  if (!saved || !current) return 0
  if (saved === current) return 1
  const currentWords = new Set(current.split(' '))
  let common = 0
  for (const word of currentWords) if (words.has(word)) common++
  return 2 * common / (words.size + currentWords.size)
}

export function selectorConfidence(savedText: string | undefined, readText: () => string, sensitive: boolean): 'exact' | 'text-changed' {
  if (sensitive) return 'exact'
  const saved = normalize(savedText)
  return saved && textSimilarity(saved, new Set(saved.split(' ')), readText()) < 0.6 ? 'text-changed' : 'exact'
}

// Scores: stable ID/test ID 8, other attributes 2 each (max 4), text up to 5,
// and position up to 2 within 1/4 of the normalized viewport. Position alone
// cannot break a tie. An 8-point minimum and 2.5-point lead are both required.
export function fallbackMatch<T extends Candidate>(saved: Signature, viewport: Selection['viewport'], candidates: Iterable<T>, sensitive: boolean): T | undefined {
  const text = sensitive ? '' : normalize(saved.text)
  const words = new Set(text ? text.split(' ') : [])
  const x = (saved.bbox.x + saved.bbox.width / 2) / Math.max(1, saved.viewport.width)
  const y = (saved.bbox.y + saved.bbox.height / 2) / Math.max(1, saved.viewport.height)
  const width = Math.max(1, viewport.width)
  const height = Math.max(1, viewport.height)
  let best: T | undefined
  let bestScore = -Infinity
  let runnerUp = -Infinity
  for (const candidate of candidates) {
    const matches = (key: typeof identifyingAttributes[number]) => !!saved.attrs?.[key] && saved.attrs[key] === candidate.attrs?.[key]
    const stable = matches('id') || matches('data-testid') ? 8 : 0
    let attributes = 0
    for (let i = 2; i < identifyingAttributes.length && attributes < 4; i++) {
      if (matches(identifyingAttributes[i])) attributes += 2
    }
    const cx = (candidate.bbox.x + candidate.bbox.width / 2) / width
    const cy = (candidate.bbox.y + candidate.bbox.height / 2) / height
    const position = 2 * Math.max(0, 1 - 4 * Math.hypot(cx - x, cy - y))
    const score = stable + attributes + position + (text ? 5 * textSimilarity(text, words, candidate.text) : 0)
    if (score > bestScore) {
      runnerUp = bestScore
      bestScore = score
      best = candidate
    } else if (score > runnerUp) runnerUp = score
  }
  return bestScore >= 8 && bestScore - runnerUp >= 2.5 ? best : undefined
}
