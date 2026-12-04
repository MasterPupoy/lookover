import { describe, expect, test } from 'bun:test'
import { placeInlineNote } from '../src/renderer/src/inline-note'

const size = { width: 320, height: 180 }
describe('inline note placement', () => {
  test('places beside an element when there is room', () => {
    expect(placeInlineNote({ x: 20, y: 30, width: 80, height: 40 }, { x: 0, y: 0, width: 800, height: 600 }, size)).toEqual({ x: 108, y: 30, ...size })
  })
  test('stays beside a bottom-edge element when the left side fits', () => {
    const target = { x: 450, y: 420, width: 30, height: 20 }
    const note = placeInlineNote(target, { x: 100, y: 50, width: 390, height: 400 }, size)
    expect(note).toEqual({ x: 122, y: 264, ...size })
  })
  test('flips above a bottom-edge element when neither side fits at 390px', () => {
    const target = { x: 380, y: 420, width: 100, height: 20 }
    const note = placeInlineNote(target, { x: 100, y: 50, width: 390, height: 400 }, size)
    expect(note).toEqual({ x: 164, y: 232, ...size })
  })
  test('falls below an element when neither side fits', () => {
    expect(placeInlineNote({ x: 120, y: 80, width: 140, height: 40 }, { x: 100, y: 50, width: 390, height: 600 }, size)).toEqual({ x: 120, y: 128, ...size })
  })
  test('clamps oversized panels and out-of-view anchors inside the pane', () => {
    const bounds = { x: 40, y: 50, width: 240, height: 120 }
    const note = placeInlineNote({ x: -200, y: 900, width: 900, height: 30 }, bounds, size)
    expect(note).toEqual({ x: 46, y: 56, width: 228, height: 108 })
  })
})
