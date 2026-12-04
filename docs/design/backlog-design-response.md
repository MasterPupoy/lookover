# Design response to the backlog brief

Response to [backlog-brief.md](backlog-brief.md). Design exploration only: nothing is scheduled or built, and no file outside `docs/design/` was changed.

| Problem | Folder | Contents |
| --- | --- | --- |
| 1. Tiling with keyboard-driven modal navigation | [tiling/](tiling/) | 12 screens, flow, complete key map, options, test plan |
| 2. Workspaces and folders | [workspaces/](workspaces/) | 11 screens, flows, logins designed both ways, options, test plan |
| 3. Import and export | [sharing/](sharing/) | 8 screens, flow, options, test plan |
| 4. Agent access with an audit trail | [agent-access/](agent-access/) | 9 screens, flow, options, test plan |
| Research on established apps | [research/](research/) | How about 30 tools handle the same five problems, with sources |
| 5. App icon and identity | [app-icon/](app-icon/) | Master SVG and PNG, 16/32/48, one-colour, wordmarks, social preview, concept note with alternatives |

Each screen is `NN-name.png` plus `NN-name.html`, the same format as [compact-layout/](compact-layout/): 1512×920, or 1366×768 for the laptop case. The mockups are a visual reference; page content inside panes is a stand-in and all data is made up (`app.example.test`, `*.example.test`).

## Decisions that cut across the problems

- **The app bar stays one row.** The app name becomes the workspace name (and environment); the mode badge and the agent chip appear only when relevant.
- **Nothing new is permanently on screen.** Library, switcher, key map, agent list and activity are all overlays.
- **Panes are only ever positioned, resized or parked,** in tiling, in zen and when switching workspaces.
- **One chord, Cmd/Ctrl+J, is the only key taken from pages.**
- **Logins are named sessions shared per role, with a per-pane opt-out;** nothing saves, exports or shares a password, and the interface says so at export, import and agent connection.

## What the research changed

The [research report](research/README.md) was written after the designs. It supports the main choices (one reserved chord with single keys behind it, a typed switcher instead of a permanent tree, logins as named sessions, a preview before import, agents as named actors with revocable approval). It led to these changes:

- **Chord:** pressing Cmd/Ctrl+J a second time now passes it to the page, and F6 is a second way in. Reasons are in [tiling/](tiling/).
- **Icon:** Apple now asks for a square canvas with no pre-rounded corners, in layers. A square version and the two layers were added to [app-icon/](app-icon/).

Ideas from it that are not in the designs yet and are worth a decision:

- Number keys to switch between the few most-used workspaces.
- A base URL with a local value that stays on the machine and a shared value that is exported, as Postman does with variables.
- Showing a login set on a folder as inherited by its panes, with a marker where a pane overrides it, as Polypane does with sessions.

## Suggested order to build

1. Tiling model and presets (replaces the planned layout switch), then workspace mode on top of it.
2. Workspaces with the switcher; drawer and steps after.
3. Export and import, with environments.
4. Agent access.

The icon is independent and can be adopted at any time.

## Open questions for the product owner

1. Is Cmd/Ctrl+J acceptable as the default chord?
2. Logins: confirm shared per role as the default.
3. Do scenario steps go in, or stay out of the first workspaces release?
4. May agents create findings, and is read and manage the right default permission?
5. Which icon concept: side by side (chosen here) or the L of tiles?
