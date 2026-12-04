import type { Box } from './model'

export type Axis = 'x' | 'y'
export type Direction = 'left' | 'right' | 'above' | 'below'
export type LayoutPreset = 'columns' | 'grid' | 'focus'
export type Tile = { paneId: string } | { axis: Axis; ratio: number; first: Tile; second: Tile }
export interface Tiling { root: Tile | null; current: string | null; maximised: string | null }
export interface Divider { path: string; firstId: string; secondId: string; axis: Axis; box: Box; total: number; size: number; min: number; max: number }
export const TILE_GAP = 6
export const MIN_TILE = { width: 320, height: 240 }
export const SPLIT_REFUSAL = 'Each pane needs at least 320 × 240 to stay usable. Park a pane, maximise one, or use the Focus preset.'

const leaf = (paneId: string): Tile => ({ paneId })
export const emptyTiling = (): Tiling => ({ root: null, current: null, maximised: null })

export function tileIds(tile: Tile | null): string[] {
  return !tile ? [] : 'paneId' in tile ? [tile.paneId] : [...tileIds(tile.first), ...tileIds(tile.second)]
}

function mapTiles(tile: Tile | null, map: (id: string) => Tile | null): Tile | null {
  if (!tile) return null
  if ('paneId' in tile) return map(tile.paneId)
  const first = mapTiles(tile.first, map), second = mapTiles(tile.second, map)
  return !first ? second : !second ? first : { ...tile, first, second }
}

export function retainTiles(tiling: Tiling, ids: readonly string[]): Tiling {
  const root = mapTiles(tiling.root, id => ids.includes(id) ? leaf(id) : null)
  const tiled = tileIds(root)
  const current = tiling.current && tiled.includes(tiling.current) ? tiling.current : tiled[0] ?? null
  return { root, current, maximised: tiling.maximised ? current : null }
}

export function parkPane(tiling: Tiling, id: string): Tiling {
  return retainTiles(tiling, tileIds(tiling.root).filter(item => item !== id))
}

export function minimumTile(tile: Tile | null): Pick<Box, 'width' | 'height'> {
  if (!tile) return { width: 0, height: 0 }
  if ('paneId' in tile) return MIN_TILE
  const a = minimumTile(tile.first), b = minimumTile(tile.second)
  return tile.axis === 'x'
    ? { width: a.width + TILE_GAP + b.width, height: Math.max(a.height, b.height) }
    : { width: Math.max(a.width, b.width), height: a.height + TILE_GAP + b.height }
}

function fits(tile: Tile | null, box: Pick<Box, 'width' | 'height'>): boolean {
  const min = minimumTile(tile)
  return box.width >= min.width && box.height >= min.height
}

// Viewport overflow is parked only in this projection. Growing the window restores those tiles.
export function projectTiles(tiling: Tiling, bounds: Box, ignoreMaximised = false) {
  let root = !ignoreMaximised && tiling.maximised ? leaf(tiling.maximised) : tiling.root
  if (!fits(root, bounds)) {
    const removable = tileIds(root).reverse().filter(id => id !== tiling.current)
    for (const id of removable) {
      root = mapTiles(root, item => item === id ? null : leaf(item))
      if (fits(root, bounds)) break
    }
  }
  const tiles = new Map<string, Box>()
  const dividers: Divider[] = []
  function place(tile: Tile, box: Box, path: string): void {
    if ('paneId' in tile) { tiles.set(tile.paneId, box); return }
    const horizontal = tile.axis === 'x'
    const side = horizontal ? 'width' : 'height'
    const position = horizontal ? 'x' : 'y'
    const total = box[side] - TILE_GAP
    const min = minimumTile(tile.first)[side]
    const max = total - minimumTile(tile.second)[side]
    const size = Math.max(min, Math.min(max, Math.round(total * tile.ratio)))
    dividers.push({
      path, firstId: tileIds(tile.first)[0], secondId: tileIds(tile.second)[0],
      axis: tile.axis, total, size, min, max, box: { ...box, [position]: box[position] + size, [side]: TILE_GAP }
    })
    place(tile.first, { ...box, [side]: size }, `${path}0`)
    place(tile.second, { ...box, [position]: box[position] + size + TILE_GAP, [side]: total - size }, `${path}1`)
  }
  if (root && fits(root, bounds)) place(root, bounds, '')
  return { root, tiles, dividers }
}

export function splitPane(tiling: Tiling, bounds: Box, target: string, id: string, direction: Direction): Tiling | null {
  if (id === target) return null
  const base = parkPane(tiling, id)
  const projection = projectTiles(base, bounds)
  const box = projection.tiles.get(target)
  const axis = direction === 'left' || direction === 'right' ? 'x' : 'y'
  const before = direction === 'left' || direction === 'above'
  const split: Tile = { axis, ratio: .5, first: leaf(before ? id : target), second: leaf(before ? target : id) }
  if (!box || !fits(split, box)) return null
  // Splitting the maximised view uses its full footprint; the layout behind it is parked.
  let root = base.maximised ? split : mapTiles(base.root, item => item === target ? split : leaf(item))
  const next = { root, current: target, maximised: null }
  if (!projectTiles(next, bounds).tiles.has(id)) {
    root = mapTiles(projection.root, item => item === target ? split : leaf(item))
  }
  return { ...next, root }
}

export function swapPanes(tiling: Tiling, a: string, b: string): Tiling {
  if (a === b || !tileIds(tiling.root).includes(a) || !tileIds(tiling.root).includes(b)) return tiling
  return { ...tiling, root: mapTiles(tiling.root, id => leaf(id === a ? b : id === b ? a : id)) }
}

export function goToPane(tiling: Tiling, id: string): Tiling {
  if (id === tiling.current) return tiling
  const root = tileIds(tiling.root).includes(id) ? tiling.root
    : tiling.current ? mapTiles(tiling.root, item => leaf(item === tiling.current ? id : item)) : leaf(id)
  return { root, current: id, maximised: tiling.maximised ? id : null }
}

export function neighbour(tiles: ReadonlyMap<string, Box>, id: string, direction: Direction): string | undefined {
  const box = tiles.get(id)
  if (!box) return undefined
  const horizontal = direction === 'left' || direction === 'right'
  const forward = direction === 'right' || direction === 'below'
  const axis = horizontal ? 'x' : 'y', size = horizontal ? 'width' : 'height'
  const cross = horizontal ? 'y' : 'x', span = horizontal ? 'height' : 'width'
  let best: string | undefined, bestScore = Infinity
  for (const [other, candidate] of tiles) {
    if (id === other) continue
    const distance = forward ? candidate[axis] - box[axis] - box[size] : box[axis] - candidate[axis] - candidate[size]
    if (distance < 0) continue
    const crossGap = Math.max(0, candidate[cross] - box[cross] - box[span], box[cross] - candidate[cross] - candidate[span])
    const crossDistance = Math.abs(candidate[cross] + candidate[span] / 2 - box[cross] - box[span] / 2)
    const score = distance + crossGap * 2 + crossDistance / 1000
    if (score < bestScore) { best = other; bestScore = score }
  }
  return best
}

export function resizeTile(root: Tile | null, divider: Divider, delta: number): Tile | null {
  const size = Math.max(divider.min, Math.min(divider.max, divider.size + Math.round(delta)))
  if (size === divider.size) return root
  function resize(tile: Tile): Tile {
    if ('paneId' in tile) return tile
    const firstIds = tileIds(tile.first)
    const a = firstIds.includes(divider.firstId), b = firstIds.includes(divider.secondId)
    if (a !== b) return { ...tile, ratio: size / divider.total }
    return a ? { ...tile, first: resize(tile.first) } : { ...tile, second: resize(tile.second) }
  }
  return root && resize(root)
}

function axisUnits(tile: Tile, axis: Axis): number {
  if ('paneId' in tile) return 1
  const a = axisUnits(tile.first, axis), b = axisUnits(tile.second, axis)
  return tile.axis === axis ? a + b : Math.max(a, b)
}

export function equalise(root: Tile | null): Tile | null {
  if (!root || 'paneId' in root) return root
  const a = axisUnits(root.first, root.axis), b = axisUnits(root.second, root.axis)
  return { ...root, ratio: a / (a + b), first: equalise(root.first)!, second: equalise(root.second)! }
}

export function maximise(tiling: Tiling, id: string): Tiling {
  return tileIds(tiling.root).includes(id) ? { ...tiling, current: id, maximised: tiling.maximised === id ? null : id } : tiling
}

function sequence(tiles: Tile[], axis: Axis, weights: number[]): Tile | null {
  if (!tiles.length) return null
  if (tiles.length === 1) return tiles[0]
  const middle = Math.ceil(tiles.length / 2)
  const left = weights.slice(0, middle)
  const sum = (items: number[]): number => items.reduce((result, item) => result + item, 0)
  return { axis, ratio: sum(left) / sum(weights), first: sequence(tiles.slice(0, middle), axis, left)!, second: sequence(tiles.slice(middle), axis, weights.slice(middle))! }
}

export function preset(layout: LayoutPreset, ids: string[], current: string | null, columnWeights = ids.map(() => 1)): Tiling {
  current = current && ids.includes(current) ? current : ids[0] ?? null
  let root: Tile | null
  if (layout === 'grid') {
    const rows: Tile[] = []
    for (let i = 0; i < ids.length; i += 2) rows.push(sequence(ids.slice(i, i + 2).map(leaf), 'x', [1, 1].slice(0, ids.length - i))!)
    root = sequence(rows, 'y', rows.map(() => 1))
  } else root = sequence(ids.map(leaf), 'x', columnWeights)
  return { root, current, maximised: layout === 'focus' ? current : null }
}

export function migrateTiling(layout: LayoutPreset, panes: { id: string; hidden?: boolean; width: number | 'fill' }[], current: string | null): Tiling {
  const visible = panes.filter(pane => !pane.hidden)
  return preset(layout, visible.map(pane => pane.id), current, visible.map(pane => pane.width === 'fill' ? 480 : pane.width))
}

export function addTile(tiling: Tiling, bounds: Box, id: string, near = tiling.current): Tiling {
  if (!tiling.root) return { root: leaf(id), current: id, maximised: null }
  if (tiling.maximised) return tiling
  const { tiles } = projectTiles(tiling, bounds)
  const targets = [...tiles].sort(([a, boxA], [b, boxB]) => a === near ? -1 : b === near ? 1 : boxB.width * boxB.height - boxA.width * boxA.height)
  for (const [target] of targets) {
    for (const direction of ['right', 'below'] as const) {
      const split = splitPane(tiling, bounds, target, id, direction)
      if (split) return { ...split, current: tiling.current }
    }
  }
  return tiling
}
