export const defaultWorkspaceChord = 'J'

// A deliberately small cross-platform set; other chords can collide with native
// navigation, editing, IME, accessibility, or Lookover's existing shortcuts.
export const workspaceChords = [defaultWorkspaceChord, 'Shift+L', 'Shift+Y'] as const
export function validWorkspaceChord(value: string): boolean {
  return workspaceChords.some(chord => chord === value)
}

export const workspaceKeyGroups = [
  ['Move around', [
    [['h', 'j', 'k', 'l'], 'Focus left, down, up, right'], [['←', '↓', '↑', '→'], 'Same, with arrows']
  ]],
  ['Arrange', [
    [['v'], 'Split right'], [['s'], 'Split below'], [['H', 'J', 'K', 'L'], 'Move left, down, up, right'],
    [['<', '>'], 'Narrower, wider'], [['-', '+'], 'Shorter, taller'], [['='], 'Equal sizes'],
    [['z'], 'Maximise or restore'], [['C', 'G', 'F'], 'Columns, Grid, Focus preset']
  ]],
  ['Panes', [
    [['a'], 'Add pane'], [['d'], 'Park pane (keeps running)'], [['D'], 'Remove pane (asks first)'],
    [['o'], 'Edit URL'], [['r'], 'Reload'], [['[', ']'], 'Back, forward'], [['w'], 'Next width preset']
  ]],
  ['Review', [
    [['p'], 'Pick an element with the mouse'], [['n'], 'Note on this pane'], [['e'], 'Findings rail'],
    [['t'], 'Pane toolbars'], [['Z'], 'Zen'], [['?'], 'Open the key map']
  ]]
] as const

export const guestWorkspaceKeys = new Set<string>([
  ...workspaceKeyGroups.flatMap(([, rows]) => rows.flatMap(([keys]) => [...keys])),
  'ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'Enter', 'Escape', 'i'
])
