import { describe, expect, test } from 'bun:test'
import { fallbackMatch, sameLocatePage, selectorConfidence } from '../src/shared/locate'

const bbox = { x: 20, y: 20, width: 100, height: 40 }
const viewport = { width: 800, height: 600 }
const saved = { text: 'Review stock details', attrs: { name: 'stock' }, bbox, viewport }

describe('finding Locate', () => {
  test('a unique selector is exact for the same normalized text', () => {
    expect(selectorConfidence(saved.text, () => '  REVIEW  Stock\n Details ', false)).toBe('exact')
  })

  test('a unique selector with substantially changed text is only likely', () => {
    expect(selectorConfidence(saved.text, () => 'Download invoice', false)).toBe('text-changed')
  })

  test('fallback can use a stable test ID despite changed text and position', () => {
    const original = { ...saved, attrs: { 'data-testid': 'stock-details' } }
    const moved = { text: 'Show availability', attrs: original.attrs, bbox: { ...bbox, y: 900 } }
    expect(fallbackMatch(original, viewport, [{ ...saved, text: 'Order history' }, moved], false)).toBe(moved)
    expect(fallbackMatch(original, viewport, [saved, moved], false)).toBeUndefined()
  })

  test('fallback rejects duplicates even when one is closer and rejects weak text-only matches', () => {
    const close = { text: saved.text, attrs: saved.attrs, bbox }
    const far = { ...close, bbox: { ...bbox, x: 700 } }
    expect(fallbackMatch(saved, viewport, [close], false)).toBe(close)
    expect(fallbackMatch(saved, viewport, [far, close], false)).toBeUndefined()
    expect(fallbackMatch(saved, viewport, [{ text: saved.text, bbox }], false)).toBeUndefined()
  })

  test('sensitive paths never read or score live element text', () => {
    const readText = () => { throw new Error('Read sensitive text') }
    expect(selectorConfidence(saved.text, readText, true)).toBe('exact')
    const candidate = { bbox, attrs: saved.attrs, get text(): string { return readText() } }
    expect(fallbackMatch(saved, viewport, [candidate], true)).toBeUndefined()
  })

  test('Locate compares origin, path and query but ignores the fragment', () => {
    const url = 'https://app.example.test/reviews?role=viewer#details'
    expect(sameLocatePage(url, 'https://app.example.test/reviews?role=viewer#other')).toBe(true)
    for (const other of ['http://app.example.test/reviews?role=viewer', 'https://app.example.test/review?role=viewer',
      'https://app.example.test/reviews?role=editor']) expect(sameLocatePage(url, other)).toBe(false)
  })
})
