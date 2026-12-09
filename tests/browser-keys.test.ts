import { describe, expect, test } from 'bun:test'
import { browserAction, type BrowserKeyInput } from '../src/shared/browser-keys'

const key = (value: string, mods: Partial<BrowserKeyInput> = {}): BrowserKeyInput =>
  ({ key: value, control: false, meta: false, alt: false, shift: false, ...mods })

describe('browser keys', () => {
  test('reload and hard reload on Linux and Windows', () => {
    expect(browserAction(key('F5'), false)).toBe('reload')
    expect(browserAction(key('r', { control: true }), false)).toBe('reload')
    expect(browserAction(key('R', { control: true, shift: true }), false)).toBe('hardReload')
    expect(browserAction(key('F5', { shift: true }), false)).toBe('hardReload')
    expect(browserAction(key('F5', { control: true }), false)).toBe('hardReload')
    expect(browserAction(key('r', { meta: true }), false)).toBeUndefined()
  })

  test('address bar and history on Linux and Windows', () => {
    expect(browserAction(key('l', { control: true }), false)).toBe('focusUrl')
    expect(browserAction(key('d', { alt: true }), false)).toBe('focusUrl')
    expect(browserAction(key('ArrowLeft', { alt: true }), false)).toBe('back')
    expect(browserAction(key('ArrowRight', { alt: true }), false)).toBe('forward')
    expect(browserAction(key('BrowserBack'), false)).toBe('back')
  })

  test('macOS uses Command', () => {
    expect(browserAction(key('r', { meta: true }), true)).toBe('reload')
    expect(browserAction(key('r', { meta: true, shift: true }), true)).toBe('hardReload')
    expect(browserAction(key('l', { meta: true }), true)).toBe('focusUrl')
    expect(browserAction(key('[', { meta: true }), true)).toBe('back')
    expect(browserAction(key(']', { meta: true }), true)).toBe('forward')
    expect(browserAction(key('l', { control: true }), true)).toBeUndefined()
    expect(browserAction(key('ArrowLeft', { alt: true }), true)).toBeUndefined()
  })

  test('leaves Lookover chords, workspace chords and plain typing alone', () => {
    for (const mods of [{}, { shift: true }]) expect(browserAction(key('r', mods), false)).toBeUndefined()
    expect(browserAction(key('L', { control: true, shift: true }), false)).toBeUndefined()
    expect(browserAction(key('j', { control: true }), false)).toBeUndefined()
    expect(browserAction(key('F6'), false)).toBeUndefined()
    for (const letter of ['f', 't', 'b', 'Enter']) expect(browserAction(key(letter, { control: true, shift: true }), false)).toBeUndefined()
    expect(browserAction(key('ArrowLeft'), false)).toBeUndefined()
    expect(browserAction(key('r', { control: true, alt: true }), false)).toBeUndefined()
  })
})
