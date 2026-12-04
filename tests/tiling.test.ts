import { expect, test } from 'bun:test'
import { initialState } from '../src/shared/logic'
import { parseTiling, stateSchema } from '../src/shared/schema'
import { addTile, emptyTiling, equalise, goToPane, maximise, neighbour, parkPane, preset, projectTiles, resizeTile, splitPane, swapPanes, tileIds } from '../src/shared/tiling'

const bounds = (width: number, height: number) => ({ x: 0, y: 0, width, height })
const room = bounds(1298, 726)

test('split right and below, swap by neighbour, and collapse a parked or closed branch', () => {
  const one = addTile(emptyTiling(), room, 'a')
  const two = splitPane(one, room, 'a', 'b', 'right')!
  const three = splitPane(two, room, 'b', 'c', 'below')!
  const projected = projectTiles(three, room)
  expect([...projected.tiles]).toEqual([
    ['a', { x: 0, y: 0, width: 646, height: 726 }],
    ['b', { x: 652, y: 0, width: 646, height: 360 }],
    ['c', { x: 652, y: 366, width: 646, height: 360 }]
  ])
  const below = neighbour(projected.tiles, 'b', 'below')!
  expect(below).toBe('c')
  const moved = swapPanes(three, 'b', below)
  expect(projectTiles(moved, room).tiles.get('b')).toEqual(projected.tiles.get('c'))
  expect(tileIds(parkPane(moved, 'b').root)).toEqual(['a', 'c'])
  expect(tileIds(three.root)).toEqual(['a', 'b', 'c'])
})

test('refuses below either minimum and accepts the exact boundary', () => {
  const tiling = preset('columns', ['a'], 'a')
  expect(splitPane(tiling, bounds(645, 500), 'a', 'b', 'right')).toBeNull()
  expect(splitPane(tiling, bounds(646, 485), 'a', 'b', 'below')).toBeNull()
  expect(projectTiles(splitPane(tiling, bounds(646, 486), 'a', 'b', 'below')!, bounds(646, 486)).tiles.get('b')?.height).toBe(240)
  expect(projectTiles(splitPane(tiling, bounds(646, 486), 'a', 'b', 'right')!, bounds(646, 486)).tiles.get('b')?.width).toBe(320)
})

test('resize clamps, equalise resets, and maximise restores the same tree', () => {
  const tiling = preset('columns', ['a', 'b'], 'a')
  const [divider] = projectTiles(tiling, room).dividers
  const root = resizeTile(tiling.root, divider, 9999)
  expect(projectTiles({ ...tiling, root }, room).tiles.get('b')?.width).toBe(320)
  expect(equalise(root)).toEqual(tiling.root)
  const max = maximise({ ...tiling, root }, 'b')
  expect([...projectTiles(max, room).tiles]).toEqual([['b', room]])
  expect(maximise(max, 'b')).toEqual({ ...tiling, root, current: 'b' })
})

test('a maximised pane can split across the full workspace and park the prior neighbours', () => {
  const narrow = bounds(900, 500)
  const tiling = preset('columns', ['a', 'b'], 'a')
  expect(splitPane(tiling, narrow, 'a', 'c', 'right')).toBeNull()
  const split = splitPane(maximise(tiling, 'a'), narrow, 'a', 'c', 'right')!
  expect(tileIds(split.root)).toEqual(['a', 'c'])
  expect(split.maximised).toBeNull()
})

test('overflow parks without discarding the saved tree, and go-to replaces the current tile', () => {
  const tiling = preset('columns', ['a', 'b', 'c', 'd'], 'c')
  expect([...projectTiles(tiling, bounds(700, 500)).tiles.keys()]).toEqual(['a', 'c'])
  expect([...projectTiles(tiling, room).tiles.keys()]).toEqual(['a', 'b', 'c', 'd'])
  const selected = goToPane(tiling, 'd')
  expect(selected.root).toBe(tiling.root)
  expect(projectTiles(selected, bounds(700, 500)).tiles.has('d')).toBe(true)
  expect(tileIds(goToPane(tiling, 'e').root)).toEqual(['a', 'b', 'e', 'd'])
  const narrow = bounds(870, 500)
  const [divider] = projectTiles(tiling, narrow).dividers
  const resized = { ...tiling, root: resizeTile(tiling.root, divider, 100) }
  expect(projectTiles(resized, narrow).tiles.get('a')?.width).toBe(532)
  const grid = preset('grid', ['a', 'b', 'c', 'd'], 'a')
  expect(projectTiles(grid, narrow).tiles.get('d')).toEqual({ x: 438, y: 253, width: 432, height: 247 })
})

test('migrates old pane order, hidden state, focus, sessions and viewport widths without legacy fields', () => {
  const { tiling: _tiling, workspaces: _workspaces, folders: _folders, activeWorkspaceId: _active,
    liveWorkspaceIds: _live, ...initial } = initialState()
  const panes = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id, label: id, startUrl: 'https://app.example.test/', session: i === 2 ? 'shared' : id,
    hidden: i === 1, width: i === 0 ? 390 : 'fill'
  }))
  for (const layout of ['columns', 'grid', 'focus'] as const) {
    const state = stateSchema.parse({ ...initial, panes, layout, focusPaneId: 'c' })
    expect(state.panes.map(pane => [pane.id, pane.session, pane.width])).toEqual([
      ['a', 'a', 390], ['b', 'b', 'fill'], ['c', 'shared', 'fill'], ['d', 'd', 'fill']
    ])
    expect(state.panes[1]).not.toHaveProperty('hidden')
    expect(state).not.toHaveProperty('layout')
    expect(state.tiling.current).toBe('c')
    expect(state.tiling.maximised).toBe(layout === 'focus' ? 'c' : null)
    expect(tileIds(state.tiling.root)).toEqual(['a', 'c', 'd'])
    expect(stateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state)
  }
  expect(() => parseTiling(preset('columns', ['a', 'a'], 'a'), panes)).toThrow('Invalid pane layout')
  expect(() => parseTiling(preset('columns', ['unknown'], 'unknown'), panes)).toThrow('Invalid pane layout')
})
