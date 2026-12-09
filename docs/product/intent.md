# Intent: live multi-role web review

## Product problem

Reviewers need to compare a live web app across roles without sharing one login session between panes. Findings should accumulate for a deliberate batch hand-off, rather than triggering code edits and hot reloads while the reviewer is still browsing. A separate desktop review window keeps browsing and implementation independent.

## Frame

- **Audience:** reviewers and coding agents working on web applications. No app accounts or cloud service are required.
- **Outcome:** one desktop window shows several live panes of the same web app, each logged in as a different role. The reviewer clicks elements in any pane, writes notes, and the notes queue up with role, URL, element context and a screenshot for deliberate hand-off by copy, export or an approved local connection.
- **Performance:** the app is panes plus a thin shell. No design canvas, no repo copies, no dev-server management, no built-in agent. Keep the renderer light.

## Boundaries

- The app never edits target code and never runs an agent. Output stays on this machine: clipboard text, files and explicitly approved loopback connections.
- No third-party code copied from Onlook or Agentation. Agentation is PolyForm Shield licensed; its output format may inspire ours, its code may not be used.
- No telemetry, no network calls except to the pages the reviewer opens.
- Remote creation and publishing require explicit maintainer authorization.

## Decisions already made

- Stack: Electron + TypeScript + electron-vite, Bun as package manager.
- Session isolation: each pane is a `<webview>` with its own `partition="persist:<pane-id>"`, so cookies and storage are separate per pane and survive restart.
- Routine implementation choices stay within this document's scope. Maintainers decide remotes, data deletion and scope changes.

## Privacy constraints

- Review targets are HTTP(S) applications chosen by the reviewer. The app does not read pane sign-in fields or cookies. For Chromium HTTP authentication challenges only, the shell may take the reviewer’s input in a prompt and pass it straight to Chromium; it never prints, logs, retains, exports or sends those credentials to agents.
- Login, two-factor enrollment and recovery-code screens must not be captured. Sensitive-path filtering also excludes their element text and attributes.

HTTP authentication decision (2026-12-09, operator):

> feature request. basic auth popup not working

Show a guest-only prompt with pane and challenge identity, an unencrypted-HTTP warning, and retry or cancel. This is not saved-credential or role-login management: the app clears the fields immediately and Chromium only caches HTTP authentication in the pane’s partition until the app quits.

## Assumptions

- Two to four panes cover real RBAC reviews.
- Copy and file export (Markdown + JSON + PNGs) remain available without connecting an agent.

## Unknowns

- Whether synced navigation (all panes follow one path) is worth its complexity. Deferred by the operator.
- How well selectors stay valid across deploys.

## Terminal acceptance (root)

Using a controlled test application: two panes are logged in as different roles at the same time, both logins survive an app restart, the reviewer annotates elements in both panes, and one exported batch contains both findings with correct role labels, URLs, selectors and screenshots, readable by a coding agent without the app running.

## First slice

1. **Panes and sessions:** add, rename, remove panes; each has a label (role), a start URL and its own persistent session; pane list survives restart; basic per-pane URL bar, back, forward, reload.
2. **Annotate:** toggle pick mode on a pane; hovering highlights elements; clicking captures the element without triggering the page's own click handler; the reviewer writes a note.
   Captured: pane label, page URL and title, a CSS selector, tag, trimmed text, a few identifying attributes (`id`, `data-testid`, `aria-label`, `name`, `role`, `href`), bounding box, viewport size, timestamp.
3. **Screenshot:** each annotation stores a PNG of the pane with the element outlined. Skipped, and recorded as skipped, when the page URL matches the sensitive-path list (default: login, MFA/two-factor, recovery paths; editable).
4. **Queue and export:** a side panel lists pending findings across panes; edit or delete before export. "Export batch" writes one folder with `findings.md`, `findings.json` and the PNGs, shows its path with a copy button, and marks those findings exported.

Deferred: synced navigation, MCP endpoint, re-locating findings after reload.

## Second slice: review and hand-off

Reviewers need visible screenshots, quick copying, standalone notes, resizable and hideable panes, and less chrome.

Observed cause of the first item: the screenshot is taken automatically when an element is picked; the card said "Screenshot captured · Pending", where "Pending" meant "not exported yet", and the screenshot itself was never shown.

1. **Visible screenshots, clear status:** each finding card shows a thumbnail of its screenshot (click to view full size); the status reads "Not sent yet" / "Sent <time>" instead of "Pending". Skipped screenshots say why.
2. **Copy for agent:** one click copies all unsent findings (element findings and general notes) as Markdown to the clipboard, with absolute paths to their PNGs so a local agent can open them, and marks them sent. Under the hood it writes the same export folder as "Export batch", so the PNG paths stay valid. Each card also has a "Copy" that copies just that finding without changing its status.
3. **General notes:** add a note not tied to any page or element. It may optionally name a pane (role); it has no URL, selector or screenshot. It queues, copies and exports with the rest.
4. **Hide and resize panes:** hide a pane to a compact strip and restore it later without closing it or losing its session or page. Resize panes by dragging the gap between them; each pane also has width presets for responsive checks (e.g. 390 mobile, 768 tablet, 1280 desktop, fill). Hidden state and widths survive restart.
5. **Hide the chrome:** toggles, with keyboard shortcuts, to hide the findings sidebar, the app top bar, and the per-pane toolbars, so the panes get the whole window.
6. **Open links in a new pane:** right-clicking a link in a pane offers "Open in new pane", "Open here" and "Open in system browser". Links that would open a new window (`target=_blank`, `window.open`) open a new pane instead of being blocked. A pane opened this way uses the same login session as the pane it came from (same role), is labelled after it (e.g. "Admin 2"), and is placed next to it.
7. **Pane context:** each pane has editable free-text context (e.g. "admin@org.example.test, Admin, MFA off, Example Org"), saved with the pane and shown on it. Copy for agent, per-card Copy and Export include it: Markdown and JSON carry a "Panes" section with each referenced pane's label and context as of sending, and every finding points to its pane. A finding whose pane was removed keeps the context its pane had when the finding was captured. The field hint says not to put passwords or secrets in it. Panes opened from links start with a copy of their source pane's context.
8. **Filter and select before sending:** the findings list filters by pane/role, status (not sent / sent / all), kind (element / general note) and free-text search over note, text, URL and selector. Each card has a checkbox; "Select all shown" and "Clear selection" act on the filtered list. With a selection, Copy for agent and Export batch act on the selected findings only and their buttons show the count; with no selection they act on all unsent findings, as before. Selecting an already-sent finding is allowed and re-sends it (its sent time updates). Filters and selection are view state and need not survive restart.

## Third slice: archive

After sending a review, reviewers can clear the working queue without losing findings.

1. **Archive:** findings and general notes can be archived from a card, from the current selection, or with "Archive all sent". Archiving hides them from the default list; it does not delete them, their screenshots or any export folder. Unsent findings can be archived too, but only on purpose (per card or in a selection, never by "Archive all sent").
2. **Archived view and restore:** a list filter shows Active (default), Archived or All. Archived cards show when they were archived and can be restored or deleted permanently; permanent delete also removes the finding's capture PNG, but never exported folders.
3. **Sending ignores the archive:** with no selection, Copy for agent and Export batch still take all unsent *active* findings. Archived findings are sent only if explicitly selected in the Archived or All view.
4. Archive state survives restart. Existing findings start active.

## Fourth slice: compact layout

Maximize screen space for opening several browsers, reviewing, adding notes and comparing.

Today the guest pages get about half the window. Target, measured as the summed guest-page area over the window content area at 1440×900 with two Fill panes: at least 0.68 with the findings rail open, at least 0.83 with it collapsed.

Visual reference: `docs/design/compact-layout/` (`a-default`, `b-three-roles-picking`, `c-zen`, each `.png` + static `.html`). Reference only: no markup copied into the renderer; page content inside the mocked panes is a stand-in. Where the mockups and this text disagree, this text wins. Existing colours stay.

**Part 1, rearrange only:**

1. **App bar (~38px)** replaces the header, view bar and status line. Left to right: app name; one chip per pane in its role colour (hidden panes as dashed chips, click to restore); "+ Pane"; the status message inline, truncated; Toolbars toggle; Findings toggle with the unsent count; a "more" menu holding Sensitive paths. No subtitle. On macOS the bar merges with the title bar (hidden-inset traffic lights; the bar is the window drag region, its controls are not).
2. **Pane toolbar (~36px)**, one row, replaces the heading row, URL row and context paragraph: role colour dot, label, context as truncated text (full text on hover), back/forward/reload icon buttons, flexible URL field, width preset, Pick, and a menu with Edit, Hide and Remove. In narrow panes (e.g. the 390 preset) context and forward move into the menu, and the URL field widens while focused. A 2px role-colour line sits above the page.
3. **Workspace:** 6px padding and gaps. Hidden panes no longer take a strip in the workspace; their app-bar chip is the way back. Their guests stay alive (offscreen, never `display:none`), as today.
4. **Findings rail (300px):** header (title, unsent count, "+ Note", collapse); "Copy for agent (n)" as the primary button plus Export; one search box with filter chips for archive, status, pane and kind instead of labelled selects; one selection line (count, Select shown, Clear, Archive selection, Archive all sent); compact cards (checkbox, role dot and label, tag, status on the right, note, one-line selector, small thumbnail on the right that opens full size, existing card actions in a compact form); last export as a one-line footer with Copy path. No long hint paragraph; its meaning moves to the Copy button's tooltip.
5. **Collapsed rail:** a 44px strip with expand, unsent count, "+ Note" and Copy for agent.

Role colour is the one new piece of state Part 1 needs: each pane gets a colour from a fixed palette, assigned at creation as the next unused one (existing panes migrate in order), changeable in Edit; panes opened from links take their source pane's colour.

**Part 2 (implemented):**

6. **Inline note (done):** after picking, the note box appears next to the picked element (in the shell, overlaid on the pane; nothing injected into the guest) instead of the modal. Cmd/Ctrl+Enter saves; "Keep without note" or Escape closes it and keeps the finding. The box flips/clamps within the pane, including at 390px.
7. **Zen mode (done):** hides the app bar, pane toolbars and rail so panes run edge to edge. Each pane keeps a small floating pill (role, Pick, menu). The corner controls show the unsent count, copy findings, open an overlay rail or exit zen. Enter from More. Escape exits when focus is in the shell, after dismissing any open transient UI; inside a page, Escape stays with the page. With keyboard shortcuts enabled, Cmd/Ctrl+Shift+Enter toggles zen from either surface. The zen preference persists independently of other chrome settings.
8. **Layout switch (superseded by the fifth slice):** Columns, Grid and Focus were CSS layouts that kept existing guests attached.

9. **Opt-in keyboard shortcuts (done; operator, 2026-12-04):**

   > btw, modal keeb shortcust i think should be opt in. probably shortcuts in general. so that its friendly to our usual testers/qa people that is not used to it.

   **More → Keyboard shortcuts** is off by default, including on existing profiles. When off, Lookover does not intercept Cmd/Ctrl+Shift+F/T/B/Enter. When on, these chords toggle findings, the app bar, pane toolbars and zen in the shell or a focused guest. Local controls keep their own keys, including Escape for Pick and note dismissal, Cmd/Ctrl+Enter to save a note, and arrow keys on focused separators. Every chrome action remains reachable by mouse.

Still deferred: synced navigation, MCP endpoint, re-locating findings after reload.

## Fifth slice: tiling and workspace mode

Operator brief (2026-12-04):

> New slice for Lookover: tiling and workspace mode.

Decisions, verbatim:

> - Tiling is a split tree; Columns, Grid and Focus become presets in a Layout menu and replace the planned layout switch.
> - Workspace mode is entered with Cmd+J / Ctrl+J or F6, and left with Esc, Enter or the chord again (which also passes the chord to the page). The chord is rebindable. Intercept it with before-input-event, not a global shortcut.
> - The mode stays on until the reviewer leaves it.
> - A pane's width preset belongs to the pane: the page keeps that width inside a wider tile.
> - Minimum tile size 320 x 240; panes that do not fit are parked.

The operator previously said: "modal keeb shortcust i think should be opt in. probably shortcuts in general. so that its friendly to our usual testers/qa people that is not used to it." Workspace mode therefore has its own persisted setting, off by default, separate from Keyboard shortcuts. With workspace mode off, Cmd/Ctrl+J and F6 pass to the page. When enabled, the configured chord and F6 enter workspace mode; normal page-mode input and the independently opted-in chrome shortcuts are otherwise unchanged.

Build and review in order:

1. A saved split tree with mouse splits, drag-to-split or swap, separators, presets, maximise/restore, and pane parking. Migrate prior layouts and preserve pane order, guest widths, sessions and findings. Keep every live guest attached; change only position and size and keep inline notes next to their element.
2. Sticky workspace mode with the rebindable chord, mode badge, focus ring, hint bar, and key map and sheet. Clicking the page returns to it.
3. Go to any pane by letter, including parked panes.
4. Pick an element by letter, behind its own setting, off by default.

Part 1 was reviewed before parts 2–4 began. Chord recording offers the default and two alternatives (Cmd/Ctrl+Shift+L or Shift+Y) without taking the existing chrome shortcuts. Pick by letter labels common visible elements in the current page, then uses the same capture and sensitive-path rules as mouse Pick. The [tiling design](../design/tiling/) is the visual reference. Workspaces and their switcher, import/export, agent access and the icon are not in this slice.

2026-12-09, operator: “the layout behind” is sometimes in the way. Move **Restore layout** and its mini-map from the page overlay to the app bar (zen: corner controls).

## Sixth slice: workspaces

Operator decisions, verbatim:

> lets hold off on this thing where we keep creds, we build this last probably, agents could be the next one

> scenarios is a "usecase" of the subdirs or workspace right.we don't bake in scenarios perse

The [workspace design](../design/workspaces/) is the visual reference. Existing panes and findings become **My workspace** without changing the panes' sessions. Workspaces save their panes, context, URLs, bookmarks, split layout and parked panes. Nested folders organise workspaces. Click the workspace name to open the switcher and Library, or press Space in opt-in workspace mode.

Switching parks live panes. Up to 16 panes can stay live across all workspaces; nothing sleeps automatically to make room. Explicit sleep keeps pane setup, URL and login but loses the live page state. Duplicating a workspace or folder copies pane setup and layout, sharing each source pane's existing browser partition, but copies no findings. Ordinary new panes still get independent partitions; link-opened and shared-login copies still use their source partition. Neither deletion nor sleep clears browser site data.

Folder overviews list their workspaces with pane and active/unsent findings counts. The findings rail and its existing Copy for agent and Export batch actions scope to the workspace or folder. Deleting a workspace removes its pane setup and saved links and closes its running panes. Keep its notes and screenshots under **Unfiled notes**, or permanently delete them. Site data and existing exports remain untouched.

Folders and workspaces are generic: there are no scenario steps, pass/fail results or progress model. Workspace file import/export and its management-menu item, the app icon, agent access, and named/shared or per-role login management are out of scope. Agent access is next; credential/login management comes last.

Status: implemented. See [local use](../local-use.md#workspaces-and-folders) and the [capability checklist](../capabilities.md#workspaces-and-folders) for operation and automated proof.

Operator request (2026-12-09):

> feature: workspace level desc/info, we could write directory of the projects and or available links etc

Each workspace has a reviewer-editable plain-text Info note, not a folder note. Workspace and folder duplicates carry it over. HTTP(S) links open in a new pane; local paths are inert. Batch hand-offs include info only for workspaces represented by the findings being sent. Approved agents can read workspace info in scope, never edit it.

## Seventh slice: agent access

Operator decisions, verbatim (2026-12-04):

> - Transport: **MCP plus a small `lookover` CLI** for scripts that speak neither. MCP server bound to 127.0.0.1 only, running only while Lookover runs.
> - Default permission at approval: **read and manage** (take, resolve with reply and link, archive with the "Ask me before an agent archives" switch available); read only selectable per agent.
> - Agents may **not create findings** in this release.
> - Scope: **the reviewer picks a workspace or folder when approving** an agent (default: the current workspace). The agent sees and acts only within that scope.

The first scope is read, write and an append-only audit of findings. Approved agents can list and fetch findings in scope with their approved capture context; manage permission adds take, release, resolve with reply and optional link, and archive. Only the reviewer can reopen, take back, restore or edit the reviewer's note. Reading an unsent finding moves it to Sent; the line is Not sent → Sent → Taken → Resolved, with archive separate. The audit records who, when, what, before and after; the reviewer can inspect a card's history or scoped activity.

Agents never get access to credentials or input values as fields, cookies, live site data, browser sessions or page control. Sensitive-path findings stay minimal. Agents cannot change the reviewer's note text. Copy and export remain available without connecting an agent.

> No masking anywhere; agents see what you see (typed values can show in pixels).

> Remember approvals across restarts instead (revocable in More › Agents)

Creating issues, dispatching work to a fleet and other follow-up work are agent work; Lookover only records what the agent reports back. Agents creating findings, credential/login management, workspace import/export and cloud services are out of scope. Credential/login management remains last.

Existing intent (operator, 2026-12-04):

> yeah, i think the first few features for agents is the management of our items, currently the only usecase i have is for agents to read my stuff and prolly create issues or send the items to my fleet etc. which i think is agent work. we just need to provide a clean interface to make the readwrite and audit of what happened  seamless

Status: implemented. See [local agent access](../local-use.md#agent-access) and the [capability checklist](../capabilities.md#agent-access). Findings, approval identity/permission/scope and archive preference persist. Disconnecting ends a session without forgetting the approval.

Setup feedback from the operator:

> hmmm, isnt this too complex. can't we just have a single button to copy and paste. im not sure which is which

**More → Agents** now remembers the client choice and has one **Copy setup** button. Each copy makes a fresh credential in the chosen client's format. Raw setup, the checkout CLI, and credential and archive options are under **Advanced**. First approval is where the reviewer chooses the scope and permission.

## Backlog (not scheduled)

Raw (2026-12-04):

> timing and keyboard driven modal vim like navigation of a workspace. workspace grouping where we can gather pages/links etc. and create workspace subdirs to organize works/scenarios and notes. usueful for the manual parts of the testing. and then import export ala postman type of work

("timing" means "tiling", operator correction.)

Interpretation, to be confirmed before building:

- **Workspaces:** see the [sixth slice](#sixth-slice-workspaces); no longer backlog.
- **Import/export (Postman-style):** a workspace or folder exports to one file (structure, links, pane setup, notes; never cookies or credentials) that a peer can import.

Raw (2026-12-04):

> lets add a backlog if we need to rearchitect our dirs code management. we want to atleast have a central interface/domain and the intent is we can easily rewrite the parts as long as we have this interface. also good place to make our app easily pluggable/modifiable by maintaining sane seams/ports etc. so as long as a tool/library meets a list of items we can easily create a swap for it. maintain a capability list as well.

- **Core domain with ports (re-architecture):** a central domain (panes, sessions, findings, notes, exports, workspaces) with no Electron or UI imports, reached only through named ports. Each port lists the capabilities an implementation must provide, so a part can be rewritten or swapped (for example the browser engine, capture, storage, clipboard, export format, picker) by writing a new adapter that meets that list and passes the same contract tests. Candidate ports to validate: browser surface (create/park/resize a pane, isolated and shared sessions, navigation, new-window handling), element picker, page capture, state store, capture store, clipboard, export writer, app shell/IPC. The directory layout follows the seams (`domain/`, `ports/`, `adapters/<tech>/`, `app/`).
- **Capability list:** [docs/capabilities.md](../capabilities.md) now exists as the first step of the core-domain work above. It maps current behavior to its implementation, candidate port and automated proof, and is the checklist a replacement adapter must meet.

## Maintained area

One app area, maintained with this product contract. Entry points are listed in `AGENTS.md`.
