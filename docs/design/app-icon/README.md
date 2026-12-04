# App icon and identity

Design work for problem 5 of the [backlog brief](../backlog-brief.md). The files here are ready to use but nothing in `build/` has been replaced: adopting the icon is your call (see "Adopting it").

![Review sheet: the chosen icon and two alternatives at 180, 64, 48, 32 and 16px on light and dark](review-sheet.png)

## Concept: side by side, one marked

Two panes stand side by side in two role colours, blue and orange: the same page seen through two logins. Each shows the same element in the same place. On the right pane that element is outlined, the way Pick outlines it, and a note bubble is attached to its corner. That is the product in one picture: look over two versions of a page, mark what differs.

- No checkmark, no pass or fail colour, no browser or compass shape.
- The dark rounded square is the app's own chrome colour; the panes use the first two role colours, so the icon matches what the reviewer sees on opening the app.
- At 16px it reduces to two coloured bars and a white dot, which is still "two panes, one marked".

## Files

| File | Use |
| --- | --- |
| `icon.svg`, `icon.png` (1024×1024) | Master. Rounded square 824×824 centred on a 1024 canvas with a 100px margin, corner radius 185. |
| `icon-square.svg/.png` (1024×1024), `macos-layers/background.svg`, `macos-layers/foreground.svg` | The same design on a full square canvas with no rounded corners, and split into a background and a foreground layer. This is the form Apple now asks for: the system applies the corner mask and the glass effects itself. Use these if the macOS icon is built with Icon Composer. |
| `icon-48.svg/.png`, `icon-32.svg/.png`, `icon-16.svg/.png` | Hand-tuned small sizes, drawn on the pixel grid with fewer details. 48 keeps the outline and bubble; 32 drops the page details; 16 is two bars and a dot and fills the whole square, because a margin wastes pixels at that size. |
| `icon-mono.svg`, `icon-mono-32.png`, `icon-mono-16.png` | One colour, transparent background, for a tray or menu-bar icon and a favicon. Black in the file; use it as a template image or recolour it. |
| `wordmark-on-light.svg/.png`, `wordmark-on-dark.svg/.png` | Icon plus "Lookover" for the README. The two o's take the two pane colours. Letters are outlines, so no font is needed. |
| `social-preview.png` (1280×640), `social-preview.svg` | GitHub repository social preview. |
| `alternatives/` | The two concepts not chosen. |
| `review-sheet.png` | All three concepts at several sizes, on light and dark, with enlarged views of the 32 and 16px versions and the one-colour variant. |

## Alternatives considered

1. **Side by side, one marked** (chosen). Says exactly what the brief asks for and keeps continuity with the placeholder, minus the checkmark.
2. **Tiles forming an L** (`alt-b-tiles-l`). A tall pane and a short pane make an L for Lookover, with a dashed pick outline and dot in the open corner. The strongest monogram and very clear at 16px, and it anticipates tiling. It says "layout" more than "compare two logins", and a dashed line does not survive below 32px.
3. **Two o's** (`alt-c-two-o`). The double o of Lookover as two panes that are also two eyes looking the same way. Friendly and memorable, simplest of the three. It reads as a character rather than a tool and says nothing about marking; it would suit a mascot better than an app icon.

If the product leans further into tiling, concept 2 is the one to revisit.

## Adopting it

- Copy `icon.svg` and `icon.png` over `build/icon.svg` and `build/icon.png`. `electron-builder.yml` already points at `build/icon.png` for all three platforms.
- The build derives small sizes by scaling the 1024 master. To use the hand-tuned 16, 32 and 48px versions on Windows, the `.ico` has to be assembled from these PNGs instead of generated; on Linux they can be shipped as an icon set. That is a build change, not done here.
- The README can use `wordmark-on-light.png` and `wordmark-on-dark.png` with GitHub's light and dark image switching.

## Things to check before shipping

- **macOS.** Checked against Apple's Human Interface Guidelines on 4 December 2026 (see [research](../research/README.md), section 5). Apple now specifies a square 1024×1024 layout with no pre-rounded corners, made of a background and foreground layers, with the system adding the mask and effects; it also accepts a flat bitmap. `icon.svg` is the older pre-rounded form with a margin, which is what a plain Electron build has used until now. Two things are not settled by the guidelines: how current macOS displays a pre-rounded icon like `icon.svg`, and how an Electron build without Xcode ships a layered icon. Try `icon.png` and `icon-square.png` in a packaged build on the newest macOS and keep whichever the Dock shows correctly.
- **Windows.** Microsoft's guidance asks for at least 16, 24, 32, 48 and 256px. A hand-tuned 24px is not included; the 32px design scaled down is the nearest.
- **Similarity.** The icon was drawn from scratch for this brief, but it has not been compared against the Onlook or Agentation marks or searched against registered trademarks. A quick look at both, and at other two-pane icons, is worth doing.
- **32px.** The hand-tuned 32 is serviceable; the outline and bubble are at the limit of what fits. If it looks busy in the Windows taskbar, use the 16px design scaled to 32.

## Rights

Original artwork made for this repository, intended to be released under the repository's MIT license along with everything else here. The wordmark's letter shapes are outlines of Inter SemiBold, which is licensed under the SIL Open Font License 1.1; that licence allows this use.
