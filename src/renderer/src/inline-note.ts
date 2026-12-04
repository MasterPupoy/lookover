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
  let x = anchor.x + anchor.width + gap
  let y = anchor.y
  if (x + width > right) {
    x = anchor.x - gap - width
    if (x < left) {
      x = anchor.x
      y = anchor.y + anchor.height + gap
      if (y + height > bottom) y = anchor.y - gap - height
    }
  }
  if (y + height > bottom) y = anchor.y - gap - height
  return {
    x: Math.max(left, Math.min(x, right - width)),
    y: Math.max(top, Math.min(y, bottom - height)),
    width,
    height
  }
}
