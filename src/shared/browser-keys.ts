export type BrowserAction = 'reload' | 'hardReload' | 'back' | 'forward' | 'focusUrl'

export interface BrowserKeyInput {
  key: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/**
 * Familiar browser keys that act on the current pane. Always on: they mirror what
 * testers expect from any browser, and none of them collides with Lookover's
 * opt-in chrome chords (Cmd/Ctrl+Shift+F/T/B/Enter) or the workspace chords.
 * F6 stays with workspace mode and the page.
 */
export function browserAction(input: BrowserKeyInput, mac: boolean): BrowserAction | undefined {
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key
  const primary = mac ? input.meta && !input.control : input.control && !input.meta
  const bare = !input.control && !input.meta && !input.alt
  if (key === 'F5' && !input.alt && !input.meta) return input.shift || input.control ? 'hardReload' : 'reload'
  if (primary && !input.alt && key === 'r') return input.shift ? 'hardReload' : 'reload'
  if (primary && !input.alt && !input.shift && key === 'l') return 'focusUrl'
  if (!mac && input.alt && !input.control && !input.meta && !input.shift) {
    if (key === 'd') return 'focusUrl'
    if (key === 'ArrowLeft') return 'back'
    if (key === 'ArrowRight') return 'forward'
  }
  if (mac && primary && !input.alt && !input.shift) {
    if (key === '[') return 'back'
    if (key === ']') return 'forward'
  }
  if (bare && !input.shift && key === 'BrowserBack') return 'back'
  if (bare && !input.shift && key === 'BrowserForward') return 'forward'
  return undefined
}
