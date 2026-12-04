# Tiling and keyboard-driven workspace mode

Design exploration for problem 1 of the [backlog brief](../backlog-brief.md). Nothing here is built. Each screen is a PNG plus a static HTML mockup at 1512×920 (laptop screens at 1366×768). The mockups are a visual reference: copy sizes, spacing and colours, not the markup.

## Recommendation in short

- **Tiling model:** a split tree. Every pane sits in a tile; a tile splits right or below; tiles are laid out by position and size only, so no pane is ever moved in the document or re-created (constraint 1).
- **Presets replace the layout switch.** Columns, Grid and Focus are one-key rearrangements of the same tree, in a Layout menu.
- **Two modes.** Page mode is the default and sends every key to the page. Workspace mode is entered with one chord, **Cmd+J / Ctrl+J**, and left with Esc, Enter or the same chord. The chord is the only key the app ever takes from a page, and it can be rebound.
- **The mode is shown three ways at once,** none of them colour alone: a filled WORKSPACE badge in the app bar, a white ring on the current pane with the other panes dimmed, and a key-hint bar at the bottom.
- **Letter hints** are used for jumping to a pane (worth it from about five panes up, and the only practical way to reach parked panes) and offered for picking elements, which needs testing.

## Screens

| File | State |
| --- | --- |
| `01-page-mode` | Default. Three tiled panes, Admin current (ring in its role colour), PAGE badge showing the chord. Supplier is on the 390 width preset inside a wider tile: the page keeps 390 and the tile shows gutters. |
| `02-workspace-mode` | Workspace mode. WORKSPACE badge, white ring, other panes dimmed, pane numbers, hint bar. |
| `03-cheat-sheet` | Complete key map, opened with `?`. |
| `04-go-to-pane-16` | Many items: 16 panes, 6 tiled and 10 parked. `g` shows a letter on every pane and lists the parked ones. |
| `05-split-prompt` | `v` split right: outline of the new tile and what to put in it (new pane, copy sharing the session, a parked pane). |
| `06-mouse-drag-and-menu` | Mouse parity: drag a pane by its toolbar onto drop zones (edges split, middle swaps), and the same commands in the pane menu. |
| `07-maximised` | `z` maximises one pane; a small map shows the layout behind it. |
| `08-zen-workspace-mode` | Zen with workspace mode on: the ring, a mode pill and the hint bar are the only chrome. |
| `09-laptop-grid-layout-menu` | Laptop width, Grid preset, Layout menu open. |
| `10-error-pane-too-small` | Error: a split refused because the result would be under 320 × 240, with ways out. |
| `11-empty` | No panes yet. |
| `12-pick-by-letter` | `f`: letter hints on the elements of the current page, to capture one without the mouse. |

## Flow: arrange panes by keyboard

1. Reviewer is typing in Admin (page mode). Presses **Cmd+J**. The badge turns to WORKSPACE, Admin gets the white ring, the hint bar appears (`02`).
2. `v` splits Admin to the right; the prompt asks what goes there (`05`). `1` puts the parked Approver pane in the new tile. Approver was running offscreen the whole time, so it appears at once with its page as it was.
3. `l` moves focus to Approver. `L` moves Approver one slot right. `>` twice widens it.
4. `z` maximises it to read a long page (`07`); `z` again restores the layout.
5. `G` applies the Grid preset to all visible panes.
6. **Enter** returns to page mode with the keyboard in Approver's page. Esc would return to the page the reviewer came from.

## Key map (workspace mode)

Entering and leaving

| Key | Action |
| --- | --- |
| Cmd+J (macOS), Ctrl+J (Windows, Linux) | Enter workspace mode from anywhere, including while typing in a page. Rebindable. |
| The same chord again | Leave, and pass the chord on to the page, so a page that uses Cmd/Ctrl+J still gets it. |
| F6 | Second way in, for people whose setup takes the chord. |
| Click the PAGE badge | Same, by mouse. |
| Enter or `i` | Leave, and type in the current pane's page. |
| Esc | Leave, back to the page that had the keyboard before. |
| Click inside a page | Leave; that pane becomes current. |

Move around

| Key | Action |
| --- | --- |
| `h` `j` `k` `l`, or arrows | Focus the pane to the left, below, above, right. |
| `1`–`9` | Focus pane by number (chip order). |
| `g` then a letter | Go to any pane, parked ones included. A parked pane takes the place of the current one. |
| `` ` `` | Previous pane. |

Arrange

| Key | Action |
| --- | --- |
| `v` | Split right. |
| `s` | Split below. |
| `H` `J` `K` `L` | Move the pane left, down, up, right (swaps with its neighbour). |
| `x` then a letter | Swap with another pane. |
| `<` `>` | Narrower, wider. |
| `-` `+` | Shorter, taller. |
| `=` | Equal sizes. |
| `z` | Maximise or restore. |
| `C` `G` `F` | Columns, Grid, Focus preset. |

Panes

| Key | Action |
| --- | --- |
| `a` | Add pane. |
| `d` | Park pane (hidden, keeps running). |
| `D` | Remove pane (asks first). |
| `o` | Edit the URL (Esc returns to workspace mode). |
| `r` | Reload. |
| `[` `]` | Back, forward. |
| `w` | Next width preset. |

Review

| Key | Action |
| --- | --- |
| `p` | Pick an element with the mouse. |
| `f` then a letter | Pick an element by letter. |
| `n` | Note on this pane. |
| `e` | Findings rail. |
| `t` | Pane toolbars. |
| `Z` | Zen. |
| `?` | Key map. |
| Space | Workspace switcher (see [workspaces](../workspaces/)). |

The existing Cmd/Ctrl+Shift+F, T and B shortcuts stay.

Mouse parity: every command above is also in the pane menu, the Layout menu, a toolbar button or a drag (`06`).

## Options considered

**How to enter workspace mode**

| Option | For | Against |
| --- | --- | --- |
| Sticky mode on one chord (recommended) | One key to learn; long arranging sessions need no modifier; the mode is visible so it is hard to be lost in. | The chord is taken from pages. Any chord collides with something somewhere, so it must be rebindable. |
| Prefix chord, one command, back to the page (tmux style) | Never "stuck" in a mode. | Every action costs two keystrokes; resizing in steps is tedious; no place for a persistent hint bar. |
| Double-tap a modifier | No chord taken from pages. | Timing-dependent, collides with sticky-keys accessibility settings and some input methods, hard to discover, cannot be shown as a key cap. |
| Esc, as in vim | Familiar to vim users. | Breaks constraint 2: pages use Esc to close dialogs and menus. |
| Hold a modifier for every command (i3 style) | No mode at all. | Collides with page and OS shortcuts on every key; nothing to show on screen. |

Cmd/Ctrl+J was chosen because browsers reserve Ctrl+J for themselves on Windows and Linux, so web apps rarely bind it, and it sits under the same hand as `h j k l`. The [research](../research/README.md) (section 1) supports keeping it and found no clearly better single chord. What it found:

- Slack uses Cmd/Ctrl+J, so a page-level shortcut is lost there. Hence the pass-through: pressing the chord a second time sends it to the page, as tmux does with its prefix.
- On macOS the Japanese input method uses Control+J; Cmd+J avoids it. Ctrl+J against input methods on Windows and Linux is not verified and needs a hands-on test.
- 1Password and Bitwarden do not use it. Cmd/Ctrl+K, Ctrl+\\, Ctrl+Space and Cmd+` are all worse.
- F6 is the documented key for moving between regions of a window on Windows, so it is offered as a second binding.
- For the builder: intercept the chord with Electron's `before-input-event` rather than a global shortcut, which is unreliable on some keyboard layouts.

The research also raises a choice this design leaves open: tools such as Zellij's "unlock-first" preset and tmux drop back to the page after one command, while this design stays in workspace mode until Esc or Enter. Staying is better for arranging several panes in a row; dropping back is safer against typing into the wrong place. It is question 3 in the test list below.

**Focus indication.** Role-coloured ring in page mode and white ring in workspace mode (recommended, works in zen and does not depend on telling colours apart) versus a highlighted toolbar only (invisible when toolbars are hidden) versus dimming alone (too subtle with two panes).

**Width presets inside tiles.** The preset belongs to the pane, not the tile: the page renders at 390 and the tile shows gutters (recommended), versus the preset resizing the tile (fights the layout), versus scaling the page down (text becomes unreadable and no longer matches the device).

**16 panes.** Tile only what stays usable (at least 320 × 240 each), park the rest, and make parked panes one keystroke away (`g`), versus allowing 16 tiny tiles.

## What to test with users

1. Do people notice which mode they are in after being interrupted? Count keys typed into the wrong place.
2. Does Cmd/Ctrl+J collide with anything in the web apps they review or their OS setup?
3. Sticky mode versus one-shot prefix: which do vim and tmux users expect, and which do non-vim users cope with?
4. Is `v` / `s` for split right / below guessed correctly, or do people expect the opposite?
5. Pick by letter (`12`): faster than the mouse, or noise? How many hints before it stops being readable?
6. At laptop width, how many tiled panes do people actually keep before they park one?
