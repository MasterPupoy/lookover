import type { Box } from '../../shared/model'

export function placeInlineNote(anchor: Box, bounds: Box, size: { width: number; height: number }): Box {
  const inset = Math.min(6, bounds.width / 2, bounds.height / 2)
  const left = bounds.x + inset
  const top = bounds.y + inset
  const right = bounds.x + bounds.width - inset
  const bottom = bounds.y + bounds.height - inset
  const width = Math.min(size.width, right - left)
  const height = Math.min(size.height, bottom - top)
  const gap = 8
  const after = anchor.x + anchor.width + gap
  const before = anchor.x - gap - width
  const below = anchor.y + anchor.height + gap
  const above = anchor.y - gap
  const side = after + width <= right ? after : before >= left ? before : null
  const x = side ?? anchor.x
  // A side placement stays alongside the element; only its cross-axis is clamped.
  const y = side !== null ? anchor.y
    : below + height <= bottom || bottom - below >= above - top ? below
    : above - height
  return {
    x: Math.max(left, Math.min(x, right - width)),
    y: Math.max(top, Math.min(y, bottom - height)),
    width,
    height
  }
}
