import { nativeImage, type NativeImage, type WebContents } from 'electron'

type Region = [left: number, top: number, right: number, bottom: number]
interface CaptureMask { width: number; height: number; regions: Region[] }

// Read only viewport geometry, using an isolated world so a page cannot replace
// the DOM methods with code that reports an empty or incomplete mask.
export async function captureMask(guest: WebContents): Promise<CaptureMask> {
  return await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: `(() => {
    const regions = []
    const controls = 'input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox], '
      + 'iframe, frame, object, embed, canvas, video';
    for (const element of document.querySelectorAll('body *')) {
      if (!(element.localName.includes('-') || element.shadowRoot || element.matches(controls))) continue;
      const { left, top, right, bottom } = element.getBoundingClientRect();
      if (right > left && bottom > top) regions.push([left, top, right, bottom]);
    }
    return { width: innerWidth, height: innerHeight, regions };
  })()` }]) as CaptureMask
}

export function maskedPng(image: NativeImage, mask: CaptureMask): Buffer {
  if (!mask.regions.length) return image.toPNG()
  const { width, height } = image.getSize()
  const horizontal = width / mask.width
  const vertical = height / mask.height
  const pixels = image.toBitmap()
  if (!width || !height || !Number.isFinite(horizontal) || !Number.isFinite(vertical) || pixels.length !== width * height * 4)
    throw new Error('Could not safely mask the capture. Pick the element again.')
  const fill = Buffer.from([0x29, 0x1d, 0x14, 0xff])
  for (const [x0, y0, x1, y1] of mask.regions) {
    // Include nearby control chrome (e.g. outlines or spellcheck underlines).
    const left = Math.max(0, Math.floor((x0 - 8) * horizontal))
    const right = Math.min(width, Math.ceil((x1 + 8) * horizontal))
    const top = Math.max(0, Math.floor((y0 - 8) * vertical))
    const bottom = Math.min(height, Math.ceil((y1 + 8) * vertical))
    if (right <= left) continue
    for (let y = top; y < bottom; y++) pixels.fill(fill, (y * width + left) * 4, (y * width + right) * 4)
  }
  return nativeImage.createFromBitmap(pixels, { width, height }).toPNG()
}
