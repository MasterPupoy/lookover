# App icon and identity

Design work for problem 5 of the [backlog brief](../backlog-brief.md). The design brief originally recommended **Side by side, one marked**. The operator chose **Tiles forming an L** for the app icon.

![Review sheet: the original recommendation and two alternatives at 180, 64, 48, 32 and 16px on light and dark](review-sheet.png)

## Original recommendation: side by side, one marked

Two panes stand side by side in two role colours, blue and orange: the same page seen through two logins. Each shows the same element in the same place. On the right pane that element is outlined, the way Pick outlines it, and a note bubble is attached to its corner. That is the product in one picture: look over two versions of a page, mark what differs.

- No checkmark, no pass or fail colour, no browser or compass shape.
- The dark rounded square is the app's own chrome colour; the panes use the first two role colours, so the icon matches what the reviewer sees on opening the app.
- At 16px it reduces to two coloured bars and a white dot, which is still "two panes, one marked".

## Original design files

| File | Use |
| --- | --- |
| `icon.svg`, `icon.png` (1024×1024) | Master. Rounded square 824×824 centred on a 1024 canvas with a 100px margin, corner radius 185. |
| `icon-square.svg/.png` (1024×1024), `macos-layers/background.svg`, `macos-layers/foreground.svg` | The same design on a full square canvas with no rounded corners, and split into a background and a foreground layer. This is the form Apple now asks for: the system applies the corner mask and the glass effects itself. Use these if the macOS icon is built with Icon Composer. |
| `icon-48.svg/.png`, `icon-32.svg/.png`, `icon-16.svg/.png` | Hand-tuned small sizes, drawn on the pixel grid with fewer details. 48 keeps the outline and bubble; 32 drops the page details; 16 is two bars and a dot and fills the whole square, because a margin wastes pixels at that size. |
| `icon-mono.svg`, `icon-mono-32.png`, `icon-mono-16.png` | One colour, transparent background, for a tray or menu-bar icon and a favicon. Black in the file; use it as a template image or recolour it. |
| `wordmark-on-light.svg/.png`, `wordmark-on-dark.svg/.png` | Icon plus "Lookover" for the README. The two o's take the two pane colours. Letters are outlines, so no font is needed. |
| `social-preview.png` (1280×640), `social-preview.svg` | GitHub repository social preview. |
| `alternatives/` | The L of tiles and two-o concepts. The app's L of tiles is based on [`alt-b-tiles-l.svg`](alternatives/alt-b-tiles-l.svg). |
| `review-sheet.png` | All three concepts at several sizes, on light and dark, with enlarged views of the 32 and 16px versions and the one-colour variant. |

## Alternatives considered

1. **Side by side, one marked** (original recommendation). Says exactly what the brief asks for and keeps continuity with the placeholder, minus the checkmark.
2. **Tiles forming an L** (`alt-b-tiles-l`, adopted). A tall pane and a short pane make an L for Lookover, with a dashed pick outline and dot in the open corner. The strongest monogram and very clear at 16px. It says "layout" more than "compare two logins", and a dashed line does not survive below 32px.
3. **Two o's** (`alt-c-two-o`). The double o of Lookover as two panes that are also two eyes looking the same way. Friendly and memorable, simplest of the three. It reads as a character rather than a tool and says nothing about marking; it would suit a mascot better than an app icon.

## Adopting it

The production master is [`build/icon.svg`](../../../build/icon.svg). The variants in `build/icon-{16,24,32,48}.svg` are drawn on the pixel grid: 48 keeps the dashed outline, 32 uses a single outline, and 24 and 16 keep just the tiles and dot. The 16px version fills the canvas.

Run `sh build/generate-icons.sh` from the repo root after editing the SVGs. The script needs `rsvg-convert` (librsvg) and `magick` (ImageMagick 7; on macOS install both with `brew install librsvg imagemagick`). Normal builds use the checked-in binaries and need neither tool:

- macOS uses `build/icon.png`, a flat 1024×1024 bitmap. The generator removes the background clip so the system can mask the full square. This build does not use Icon Composer layers.
- Windows uses `build/icon.ico`, with 16, 24, 32, 48, 64 and 256px images.
- Linux uses `build/icons/`, with PNGs at 16, 24, 32, 48, 64, 128, 256 and 512px. The 256px image is also the Linux window icon and the Windows development window icon.

## Shipping notes

- **macOS.** Apple specifies a square 1024×1024 layout with no pre-rounded corners and separate background and foreground layers for Icon Composer. A flat bitmap is also accepted. See [research](../research/README.md), section 5, for the Human Interface Guidelines reference. The original `macos-layers/` files show the layer split for the side-by-side concept only.
- **Similarity.** The icon was drawn from scratch for this brief, but it has not been compared against the Onlook or Agentation marks or searched against registered trademarks. A quick look at both, and at other two-pane icons, is worth doing.

## Rights

Original artwork made for this repository, intended to be released under the repository's MIT license along with everything else here. The wordmark's letter shapes are outlines of Inter SemiBold, which is licensed under the SIL Open Font License 1.1; that licence allows this use.
