# Lookover design research: tiling, workspaces, export, agent access, icon

Date: 4 December 2026

**Scope.** How established tools handle the five problems Lookover is designing next: a modal keyboard layer for tiling panes, workspaces in folders, single-file import/export with environments, local agent access with an audit trail, and an app icon. Everything below was read from the linked pages on 4 December 2026. Where a page did not state something, it is marked **unverified** and not filled in from memory. Proposals for Lookover are labelled as recommendations; they are inferences from the sources, not things the sources say.

## Top takeaways

1. **Keep one reserved chord and make everything else bare keys.** Zellij ships an "unlock-first" preset for exactly our situation: the app starts locked, one key (Ctrl g) unlocks, then single letters act, and it drops back to locked afterwards ([Zellij presets](https://zellij.dev/documentation/keybinding-presets.html)). Page mode = locked; workspace mode = unlocked.
2. **Cmd/Ctrl+J is a reasonable toggle, but add a pass-through.** tmux sends its prefix to the application when the prefix is pressed twice ([tmux wiki](https://github.com/tmux/tmux/wiki/Getting-Started)). Do the same: J-chord twice delivers the chord to the page. Make the chord rebindable.
3. **Intercept with `before-input-event`, not `globalShortcut`.** Electron fires it before the page gets keydown and lets the app cancel delivery; `globalShortcut` has a long-standing macOS problem on non-QWERTY layouts ([Electron](https://www.electronjs.org/docs/latest/tutorial/keyboard-shortcuts)).
4. **Show the mode in a persistent strip plus a delayed hint popup.** Zellij keeps mode shortcuts in a bottom status bar ([Zellij tutorial](https://zellij.dev/tutorials/basic-functionality/)); which-key opens a key list after 200 ms and can stay open for repeated presses ([which-key](https://github.com/folke/which-key.nvim)). In Lookover the 38px app bar can carry the mode chip, so no new row is needed.
5. **Number the panes on demand.** tmux overlays each pane's number and size and a digit jumps to it ([tmux wiki](https://github.com/tmux/tmux/wiki/Getting-Started)); Vimium's default hint alphabet is home-row-first, `sadfjklewcmpgh` ([Vimium settings](https://raw.githubusercontent.com/philc/vimium/master/lib/settings.js)). Reuse the per-pane colour chips as the jump labels.
6. **Workspace switching: digits for the frequent few, a typed switcher for the rest, no permanent tree.** Polypane applies saved pane sets with Cmd+1-9 ([Polypane workspaces](https://polypane.app/docs/workspaces/)); Arc switches Spaces by number or by typing the name ([Arc Spaces](https://resources.arc.net/hc/en-us/articles/19228064149143-Spaces-Distinct-Browsing-Areas)); tmux's tree chooser adds a preview and bracketed jump keys ([tmux wiki](https://github.com/tmux/tmux/wiki/Getting-Started)).
7. **Model logins as named sessions that inherit downward.** Polypane assigns a session at project, tab or pane level with an "inherit" reset and a small blue marker on overrides ([Polypane sessions](https://polypane.app/docs/session-management/)). Lookover's roles map onto this directly, and the session store is the thing that never exports.
8. **Export: scan, then say what is left out.** Postman scans a collection for secrets before download and offers to move them out or export anyway ([Postman export](https://learning.postman.com/docs/getting-started/importing-and-exporting/exporting-data/)); Hoppscotch never puts secret values in an export ([Hoppscotch](https://docs.hoppscotch.io/documentation/features/environments)). Avoid Insomnia's behaviour of writing confidential values in plain text ([Insomnia](https://developer.konghq.com/insomnia/import-export/)).
9. **Import: scan, preview, edit, then commit.** Insomnia has an explicit Scan step that lists what was found before Import ([Insomnia import](https://developer.konghq.com/how-to/import-an-api-spec/)); VS Code opens an editable creation form with the imported profile preselected ([VS Code profiles](https://code.visualstudio.com/docs/configure/profiles)).
10. **Environments are one `base_url` variable with a local and a shared value.** Postman keeps local values on the machine and syncs only shared ones, with a selector in the top right ([Postman variables](https://learning.postman.com/docs/sending-requests/variables/variables/), [environments](https://learning.postman.com/docs/sending-requests/variables/managing-environments/)).
11. **Agents are named actors with scoped, revocable approval and a human owner.** Linear puts an agent in a separate delegate field so the person stays assignee ([Linear developers](https://linear.app/developers/agents)); 1Password's prompt names the requesting process and offers per-app, per-session or per-request approval ([1Password](https://www.1password.dev/ssh/agent/security)).
12. **Icon: one metaphor on a square 1024px canvas, no pre-rounded corners, hand-tuned 16px.** Apple now masks the corners itself ([Apple HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons)); Microsoft wants at most two metaphors and at least 16/24/32/48/256 ([design](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-design), [construction](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-construction)).

---

## 1. Tiling panes with a modal keyboard layer

| Product | What it does for this problem | Source |
|---|---|---|
| tmux | Prefix chord (Ctrl-b) then one key; prefix twice passes it through. Active pane border is green. `q` overlays pane numbers; `z` zooms one pane and any layout change unzooms. `?` lists all bindings. Mouse: click to focus, drag border to resize, right-click menu. | [wiki](https://github.com/tmux/tmux/wiki/Getting-Started), [man page](https://man7.org/linux/man-pages/man1/tmux.1.html) |
| Zellij | Sticky modes entered by a Ctrl chord (Ctrl p for panes), then single keys (`d` down, `r` right). Status bar lists mode keys. Alt+arrows / Alt+hjkl move focus without a mode. Unlock-first preset for key clashes. Since 0.45 the default pane frame is one title line, not a full border. | [tutorial](https://zellij.dev/tutorials/basic-functionality/), [presets](https://zellij.dev/documentation/keybinding-presets.html), [options](https://zellij.dev/documentation/options.html) |
| i3 | Held modifier for everything ($mod, Alt by default; the Windows key is the common swap because it clashes less). Named binding modes for rarer actions, left with Escape or Return; the bar shows the mode name by default. A separate "indicator" border colour shows where the next window will open. | [user guide](https://i3wm.org/docs/userguide.html) |
| kitty | Seven layouts incl. Stack (one window fills the space). Resize mode on ctrl+shift+r: hjkl/arrows pick and move an edge; Enter or Q exits. | [layouts](https://sw.kovidgoyal.net/kitty/layouts/index.html) |
| which-key (Neovim) | Popup of next keys after 200 ms; groups marked with "+"; Backspace goes up a level; Esc closes; loop mode keeps it open for repeats. | [README](https://github.com/folke/which-key.nvim) |
| Vimium | `f` labels links with letters; `i` enters insert mode where commands are ignored until Esc; ships with one exclusion rule (Gmail). | [README](https://github.com/philc/vimium/blob/master/README.md), [settings.js](https://raw.githubusercontent.com/philc/vimium/master/lib/settings.js) |
| VS Code | Split with Ctrl/Cmd+\\; Ctrl/Cmd+1/2/3 focus groups; Ctrl+K-prefixed chords; drag an editor to a side to create a group; double-click tab or Ctrl+K Ctrl+M to maximise; preset layouts (two columns, 2x2); "reset sizes" command. | [UI](https://code.visualstudio.com/docs/getstarted/userinterface), [custom layout](https://code.visualstudio.com/docs/configure/custom-layout) |
| Vivaldi | Drag a tab onto page content until a "Drop to tile" box appears; drop on a tile's middle to swap ("Move tile here"); vertical/horizontal/grid on Ctrl/Cmd+F9/F8/F7. | [tab tiling](https://help.vivaldi.com/desktop/tabs/tab-tiling/) |
| Arc | Split via shortcut, drag, or command bar entries named "Add Right/Left/Top/Bottom Split"; a split is saved as one sidebar item. | [Split View](https://resources.arc.net/hc/en-us/articles/19335393146775-Split-View-View-Multiple-Tabs-at-Once) |
| Windows Snap / Rectangle | Win+Z or hover on maximise opens a layout flyout; Snap Assist offers windows for the remaining zones. Rectangle previews a "footprint" before drop and cycles sizes on repeat presses. | [Snap](https://support.microsoft.com/en-us/windows/snap-your-windows-885a9b1e-a983-a3b1-16cd-c531795e6241), [Rectangle](https://github.com/rxhanson/Rectangle) |
| Polypane | Six layouts switched by single keys (h, v, c, f, s, b); Focus layout has its own pane; double-click a gap to add a pane; interactions sync across panes with per-type toggles and a "don't sync next click". | [layouts](https://polypane.app/docs/layouts/), [sync](https://polypane.app/docs/synced-interactions/) |
| Responsively / Sizzy | All devices side by side with mirrored click/scroll/navigation; Sizzy adds horizontal/vertical/float alignment, focus mode and a zen mode that hides chrome. | [Responsively](https://responsively.app/), [Sizzy](https://sizzy.co/) |
| Chrome DevTools | Width preset bar: 320, 375, 425, 768, 1024, 1440, 2560; controls hide as the toolbar narrows. | [device mode](https://developer.chrome.com/docs/devtools/device-mode) |

### Entering a command mode: comparison, and the Cmd/Ctrl+J question

| Approach | Example | Cost to the page | Notes |
|---|---|---|---|
| Prefix chord, one action, back out | tmux Ctrl-b | One chord lost; recoverable by double-press | Resize needs a repeat mechanism ([tmux wiki](https://github.com/tmux/tmux/wiki/Getting-Started)) |
| Sticky mode per task | Zellij Ctrl p / Ctrl h | Several chords lost in the default preset | Zellij added unlock-first because of app clashes ([presets](https://zellij.dev/documentation/keybinding-presets.html)) |
| Single unlock key, then letters | Zellij unlock-first (Ctrl g) | One chord lost | Returns to locked after an action |
| Esc as the way out | Vimium insert mode, which-key, kitty resize | Esc is only consumed while in the mode | [Vimium](https://github.com/philc/vimium/blob/master/README.md), [kitty](https://sw.kovidgoyal.net/kitty/layouts/index.html) |
| Held modifier | i3 $mod | A whole modifier plane lost | Works for a window manager; Alt and Ctrl planes are used by pages and browsers |

What the sources say about **Cmd/Ctrl+J as a sticky toggle with Esc/Enter to leave**:

- The shape is well supported. It is Zellij's unlock-first idea with one chord, and Escape plus Return is the exit pair i3's own example uses ([i3](https://i3wm.org/docs/userguide.html)).
- J is comparatively quiet but not empty. Chrome on Windows/Linux and Firefox on all platforms use it for Downloads ([Chrome](https://support.google.com/chrome/answer/157179), [Firefox](https://support.mozilla.org/en-US/kb/keyboard-shortcuts-perform-firefox-tasks-quickly)); this is muscle memory only, since Lookover owns the chrome. Slack binds it to "jump to latest unread" ([Slack](https://slack.com/help/articles/201374536-Slack-keyboard-shortcuts)), which is a real page-level loss. Finder uses Cmd+J for view options, which does not apply inside another app ([Apple](https://support.apple.com/en-us/102650)).
- IME: on macOS the Japanese input method uses **Control**-J (to hiragana), with Control-K/L/; beside it ([Apple Japanese IM](https://support.apple.com/guide/japanese-input-method/keyboard-shortcuts-jpim10263/mac)). Cmd+J on Mac avoids that. Whether Ctrl+J collides with Windows or Linux IMEs is **unverified**; test with Microsoft IME and fcitx/ibus before committing.
- Password managers do not use it: 1Password takes Cmd/Ctrl+\\, Cmd/Ctrl+Shift+L, Ctrl+Shift+Space and Cmd/Ctrl+Shift+X ([1Password](https://support.1password.com/keyboard-shortcuts/)); Bitwarden takes Cmd/Ctrl+Shift+L, Y, 9 and N ([Bitwarden](https://bitwarden.com/help/keyboard-shortcuts/)).
- Candidates that look worse: Cmd/Ctrl+K (search in Chrome, quick switcher in Slack), Ctrl+\\ (1Password fill), Ctrl+Space (macOS input source switch), Cmd+\` (macOS window cycling) — sources as above.
- Candidate worth adding as a second binding: **F6**. Microsoft documents it as the key for cycling between panes or major regions, with Shift+F6 backwards ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/design/input/keyboard-interactions)). Firefox uses it for the address bar ([Firefox](https://support.mozilla.org/en-US/kb/keyboard-shortcuts-perform-firefox-tasks-quickly)), so the meaning "leave the page, go to chrome" is already familiar. Weakness: function keys on laptops (unverified how often Fn is required).
- Recommendation: keep Cmd/Ctrl+J, add double-press pass-through, allow rebinding, alias F6, and match on physical key position where possible since VS Code documents layout-dependent shortcut drift and offers scan-code bindings for it ([VS Code keybindings](https://code.visualstudio.com/docs/configure/keybindings)).

### Patterns worth borrowing

- **Mode chip in the app bar**: text label ("PAGE" / "WORKSPACE") plus colour change, always visible; i3 shows the mode name in its bar by default ([i3](https://i3wm.org/docs/userguide.html)).
- **Hint strip then popup**: show 5-7 top keys inline in the app bar on entry; after about 200 ms idle, or on `?`, open the full grouped list ([which-key](https://github.com/folke/which-key.nvim), [tmux](https://github.com/tmux/tmux/wiki/Getting-Started)).
- **Sticky sub-mode only for resize**: single actions (split, focus, maximise) return to page mode; resize stays until Esc/Enter, as kitty's resize mode and which-key's loop do.
- **Focus without a mode**: Alt+arrows style direct focus moves exist in Zellij beside the modes ([tutorial](https://zellij.dev/tutorials/basic-functionality/)); consider one chord pair for next/previous pane.
- **Current pane**: coloured border on the active pane (tmux green; i3 focused class). Lookover already has a colour per pane, so thicken or brighten that pane's toolbar edge instead of adding a frame; Zellij moved to a single title line by default.
- **Split preview**: i3's indicator edge shows where the new pane lands; Vivaldi and Rectangle show the drop result before release.
- **Maximise is a toggle that self-cancels**: tmux unzooms on any layout command and flags the zoomed state in the status line.
- **Pane jump labels**: overlay a large digit/letter on each pane for a short time (tmux `q`). For element picking, use Vimium's alphabet. Follow Windows Key Tip rules: one character, never overlap another tip, avoid I/1 and O/0, dismiss on Esc ([access keys](https://learn.microsoft.com/en-us/windows/apps/develop/input/access-keys)).
- **Mouse parity**: drag pane chip or toolbar to an edge for a labelled drop box; drag the gap to resize; double-click to maximise; a layout menu with presets (two columns, 2x2) and "equalise".
- **Width presets**: Chrome's seven widths are a sane default list.

### Patterns to avoid

- Several reserved chords (Zellij default): each one is a key a web app may need.
- Held-modifier schemes: Alt/Ctrl planes belong to pages; the Windows key belongs to the OS.
- Bare-key shortcuts while a page has focus (Polypane's h/v/c/f/s/b are fine in its chrome, wrong inside our page mode).
- Hint popups with no delay: they flash for users who already know the keys.
- `globalShortcut` for the toggle ([Electron](https://www.electronjs.org/docs/latest/tutorial/keyboard-shortcuts)).

### Open questions

- Should the mode auto-exit after one action (unlock-first) or stay until Esc? Offer a setting?
- How Vimium decides not to act while a text field has focus was not covered by the pages read (**unverified**); we need our own rule for typing in the findings rail.
- Number keys for choosing a Snap zone, and how Arc, Vivaldi and VS Code draw the focused pane: **unverified**.

---

## 2. Workspaces nested in folders

| Product | What it does | Source |
|---|---|---|
| Polypane | Workspace = saved set of panes; nine numbered slots; Shift+Cmd+digit saves, Cmd+digit applies; one can be the default for new tabs. Sessions (cookies, storage) assignable per project, tab or pane. | [workspaces](https://polypane.app/docs/workspaces/), [sessions](https://polypane.app/docs/session-management/) |
| Sizzy | Reopening a project restores devices, layout, per-project sessions and tabs. | [Sizzy](https://sizzy.co/) |
| Arc | Space icons along the sidebar bottom; swipe, modifier+number, or type the name; each Space has its own theme and icon. | [Spaces](https://resources.arc.net/hc/en-us/articles/19228064149143-Spaces-Distinct-Browsing-Areas) |
| Postman | A workspace groups collections, environments and related items; environment selector sits top right. | [workspaces](https://learning.postman.com/docs/collaborating-in-postman/using-workspaces/overview/), [environments](https://learning.postman.com/docs/sending-requests/variables/managing-environments/) |
| Slack | Ctrl+K quick switcher; Cmd/Ctrl+number per workspace, number shown on the workspace icon. | [shortcuts](https://slack.com/help/articles/201374536-Slack-keyboard-shortcuts) |
| VS Code | Profile switch from the command palette; active profile shown in the title bar and as a two-letter badge; a profile sticks to a folder. | [profiles](https://code.visualstudio.com/docs/configure/profiles) |
| Obsidian | Named layouts saved and loaded from one command-palette entry; saving under the same name updates. | [workspaces](https://obsidian.md/help/plugins/workspaces) |
| tmux | Tree chooser with expand/collapse, preview toggle and direct-jump keys in brackets. | [wiki](https://github.com/tmux/tmux/wiki/Getting-Started) |
| Bruno | Collections live as plain-text files, reviewable in Git. | [Bruno](https://docs.usebruno.com/introduction/what-is-bruno) |

### Patterns worth borrowing

- **No permanent tree.** Put the current workspace name (folder / workspace) in the app bar as a button; it opens an overlay switcher. The tree appears only in that overlay or in a temporary drawer over the findings rail.
- **Switcher overlay**: type-to-filter list with folder path as secondary text, recent first, digits 1-9 for pinned ones, optional preview of the pane set (tmux preview; Polypane digits; Arc name typing).
- **Identity per workspace**: colour or two-letter badge in the app bar, like VS Code's profile badge and Arc's per-Space theme.
- **Save semantics**: explicit "save layout to workspace" (Polypane, Obsidian) versus auto-restore on reopen (Sizzy). Sizzy's is closer to a review tool: reopen and continue.
- **Session inheritance**: workspace default role, overridable per pane, with a marker and an "inherit" reset (Polypane).
- **Notes scoping**: findings belong to the workspace; show the workspace name on the rail header. Postman scopes variables narrowest-wins ([variables](https://learning.postman.com/docs/sending-requests/variables/variables/)); the same rule suits folder-level versus workspace-level notes and links.
- **Running panes on switch**: Zellij keeps hidden floating panes alive so work continues ([tutorial](https://zellij.dev/tutorials/basic-functionality/)). Recommendation: keep the last one or two workspaces' panes alive in the background, suspend the rest, and say which.

### Patterns to avoid

- A fixed sidebar tree (Arc, Postman): fine for a browser or API client, costly at 1366px.
- Nine-slot limits as the only model (Polypane): good accelerator, poor as the whole system once folders exist.
- Silent overwrite on save-by-same-name (Obsidian) without an undo.

### Open questions

- What each product does to live pages when switching was not documented for Arc, Polypane or Obsidian (**unverified**).
- Postman's workspace switcher and Linear/Raycast palettes could not be read ([Linear shortcuts page](https://linear.app/docs/keyboard-shortcuts) failed to load) — **unverified**.
- Does a checklist of manual steps belong to the workspace or to an environment run of it?

---

## 3. Import/export as one file, environments, logins

| Product | What it does | Source |
|---|---|---|
| Postman | Export collection as JSON (v2.1) after choosing a reason; scans for secrets first, then "Move to Vault" or "Export anyway". Import from file, folder, text, URL or drag and drop; cURL import shows an "Imports as" summary. Local values stay on the machine; shared values sync. | [export](https://learning.postman.com/docs/getting-started/importing-and-exporting/exporting-data/), [import](https://learning.postman.com/docs/getting-started/importing-and-exporting/importing-data/), [variables](https://learning.postman.com/docs/sending-requests/variables/variables/) |
| Insomnia | Export scopes: one collection, a project, or all data; YAML (v5) or HAR. Import: pick source, Scan, review, Import. Confidential values are exported in plain text with their names listed. | [import/export](https://developer.konghq.com/insomnia/import-export/), [import how-to](https://developer.konghq.com/how-to/import-an-api-spec/) |
| Bruno | "Share" on a collection offers Bruno, Postman or OpenAPI format. Secret variables are stored locally and encrypted; strip secrets before sharing. | [export](https://docs.usebruno.com/get-started/import-export-data/export-collections), [secrets](https://docs.usebruno.com/secrets-management/overview) |
| Hoppscotch | Secret variables never sync, are left out of exports, and show as `***`; duplicating an environment adds a "- Duplicate" suffix and drops secrets. Initial and current values. | [environments](https://docs.hoppscotch.io/documentation/features/environments) |
| VS Code | Export a profile to a `.code-profile` file or a gist; machine-specific settings are left out; import opens the creation form so contents can be changed first; partial profiles by category. | [profiles](https://code.visualstudio.com/docs/configure/profiles) |
| Polypane | Workspace files can be exported, shared and imported from a management panel. | [workspaces](https://polypane.app/docs/workspaces/) |

### Patterns worth borrowing

- **Export dialog**: scope (this workspace / this folder), checkboxes by category as VS Code does for profiles (pane setup, links, notes, checklist, findings, screenshots), and a fixed line that cannot be unchecked: "Logins, cookies and passwords are never included."
- **Pre-export scan** for tokens in saved URLs and notes, with "remove" and "export anyway" (Postman).
- **Environment = named set of variables**, minimum `base_url`, referenced in saved links as `{{base_url}}/path` (Postman). Selector in the app bar next to the workspace name; one active at a time.
- **Two values per variable**: a shared default that travels in the file and a local override that does not (Postman local/shared; Hoppscotch initial/current).
- **Import flow**: drop file, scan, preview tree with counts, editable name and destination folder, then Import (Insomnia Scan; VS Code editable form). After import, show roles needing sign-in as empty slots: "Admin: not signed in on this machine".
- **Name conflict default**: keep both with a suffix (Hoppscotch's "- Duplicate" wording is the only documented precedent found), offering Replace and Skip per item.
- **Plain-text, diffable file** (Bruno) so a workspace can live in a repo.

### Patterns to avoid

- Plain-text confidential values in the export (Insomnia).
- Export with no statement of what is excluded: Bruno's export page says nothing about environments or secrets, which leaves users testing it themselves.
- Asking for a "reason" before export (Postman): friction with no user benefit in a local tool.

### Open questions

- How Postman, Insomnia and Bruno resolve name clashes on import is not in the pages read (**unverified**).
- Should screenshots be embedded (one large file) or zipped beside a manifest?
- Do role names travel while sessions do not? (Recommended: yes.)

---

## 4. Local agent access and audit trail

| Product | What it does | Source |
|---|---|---|
| Linear | Agents are app users installed by admins, who pick team access and can revoke it. Delegating sets a `delegate`, leaving the human as assignee. Agent should acknowledge with a "thought" inside 10 seconds; session state updates from emitted activities. Six guidelines: disclose, act natively, instant feedback, visible state, stop when asked, human stays accountable. | [docs](https://linear.app/docs/agents-in-linear), [developers](https://linear.app/developers/agents), [AIG](https://linear.app/developers/aig) |
| GitHub | Settings > Applications lists authorised apps with Revoke per app and Revoke all; only the authorising person can revoke. Issue events carry an actor and timestamp. | [GitHub Apps](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps), [OAuth apps](https://docs.github.com/en/apps/oauth-apps/using-oauth-apps/reviewing-your-authorized-oauth-apps), [event types](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types) |
| 1Password SSH agent | Prompt names the requesting process and the key; approval per app until lock/quit, per terminal tab, or per request; optional timed expiry; an "all applications" checkbox. | [security](https://www.1password.dev/ssh/agent/security) |
| Claude Desktop (MCP) | Local servers listed under connectors with their tools; each action asks for approval; per-server log files. | [MCP docs](https://modelcontextprotocol.io/docs/develop/connect-local-servers) |
| VS Code (MCP) | Review publisher, command and access before trusting; servers listed with Disable/Uninstall; stopping ends only the current run. | [MCP servers](https://code.visualstudio.com/docs/copilot/customization/mcp-servers) |
| Sentry | Activity lives in the issue sidebar as a chronological history with comments; hovering a person shows when they last viewed. | [issue details](https://docs.sentry.io/product/issues/issue-details/) |

### Patterns worth borrowing

- **Connect prompt** naming the client process, the workspace it wants, and the verbs (read findings; change state; reply). Duration choices: this session / until Lookover quits / always for this workspace (1Password scopes).
- **Connected indicator** in the app bar while any agent is attached, opening a list with Disconnect per agent and Disconnect all (GitHub wording: Revoke / Revoke all).
- **Actor on every event**: who, when, what (GitHub event shape). Agent entries get a distinct avatar shape and an "agent" label; never styled like the user's own (Linear: disclose).
- **Owner plus worker**: finding shows "Taken by <agent> for <user>" (Linear delegate/assignee split).
- **Fast acknowledgement**: "taken" should appear within seconds of the agent reading a finding; show working / waiting / done states on the card (Linear's 10-second rule and visible state).
- **Activity in the rail, not a new panel**: per-card history collapsed to the latest line; a workspace-level feed as a rail tab (Sentry sidebar placement).
- **Stop control** on a card that an agent holds (Linear: disengage on request).
- **Local log file** per agent connection for debugging (Claude Desktop).

### Patterns to avoid

- A blanket "allow all applications" option (1Password offers it; too broad for state-changing access).
- Approval per action for low-risk reads: Claude Desktop's per-action model would be noisy for an agent reading 30 findings. Approve the connection, log the actions.
- "Stop" that silently allows a restart (VS Code's stop semantics) — Disconnect must mean no reconnect without a new prompt.

### Open questions

- Conflict handling (user and agent change the same finding) is not described in any page read (**unverified**). Recommendation to test: last write wins on state, both entries kept in history, card flashes "changed by agent 5s ago — undo".
- Bot badges on GitHub timelines, Jira activity, and Cursor's MCP UI could not be confirmed: the Cursor docs URL redirected to an unrelated host and [VS Code's manage-MCP page](https://code.visualstudio.com/docs/copilot/customization/manage-mcp-servers) failed to load.
- Can an agent archive, or is archive user-only?

---

## 5. App icon and identity

| Product / guide | What was verified | Source |
|---|---|---|
| Apple HIG | Simple single idea, few shapes, filled overlapping shapes over outlines, no text unless essential, no UI replicas, avoid thin lines and sharp corners. | [HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons) |
| Microsoft | 48x48 design grid; 2px outer / 1px inner radii at that size; one focal element, at most two metaphors; subtle gradients; half the icon should reach 3:1 contrast on light and dark. | [design](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-design) |
| Microsoft (Win32) | Draw 16px separately instead of scaling; drop detail, exaggerate the defining feature, straight-on view, no shadows at 24px and below. | [icons guide](https://learn.microsoft.com/en-us/windows/win32/uxguide/vis-icons) |
| Raycast | A keycap, rounded rectangle, viewed straight on; replaced an older flat round mark; alternate versions for internal and debug builds. | [blog](https://www.raycast.com/blog/a-fresh-look-and-feel) |
| Linear | Icon is for "chip" contexts with a corner radius applied by the user; wordmark preferably monochrome (#F7F8F8 or #232326). | [brand](https://linear.app/brand) |
| Warp, Arc, TablePlus, Proxyman, Polypane | No page describing these icons in words could be read ([Warp brand](https://www.warp.dev/brand) blocked; [Polypane press](https://polypane.app/press/) and [TablePlus](https://tableplus.com/) do not describe them). **Unverified** — review the live icons directly. | — |

### macOS requirements (late 2026)

- Layout is a **1024x1024 px square**; the system applies the rounded-corner mask. Supply unmasked square layers; pre-masked art degrades highlights and edges ([HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons)).
- Icons are **layered**: one background plus one or more foreground layers, which receive Liquid Glass effects from the system. Do not bake in highlights, shadows, bevels or glows ([HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons)).
- Authoring tool is **Icon Composer**; at most **four groups**; export layers as SVG where possible and leave out the canvas mask ([Xcode docs](https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer)).
- **Six appearances** on iOS/iPadOS/macOS: default, dark, clear light, clear dark, tinted light, tinted dark. The system generates any not supplied; keep the same features in all ([HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons)).
- Colour spaces: sRGB, Gray Gamma 2.2, Display P3 ([HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons)).
- **Recent changes** per the HIG change log: 9 June 2025 layered icons and Liquid Glass; 8 June 2026 Liquid Glass guidance refined; 28 October 2026 format options added — a flat bitmap is accepted, and the system then splits it into two layers itself and applies glass only to large simple shapes ([HIG](https://developer.apple.com/design/human-interface-guidelines/app-icons)).
- Icon Composer previews both macOS 26 and macOS 27 rendering; refraction settings have no visible effect before version 27 ([Xcode docs](https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer)).
- For older systems Xcode generates images from the Icon Composer file at build time; the older asset-catalog route on macOS needs an image per size ([Icon Composer](https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer), [asset catalog](https://developer.apple.com/documentation/xcode/configuring-your-app-icon)).
- **Unverified**: the exact grid measurements (they are in the downloadable template, not on the page); the exact macOS asset-catalog size list; how macOS treats an old non-conforming icon; how an Electron build (no Xcode) ships an Icon Composer file.

### Windows sizes

- Minimum set **16, 24, 32, 48, 256**; Windows picks an exact match, else the next size up and scales down ([construction](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-construction)).
- Windows 11 display sizes: title bar/tray 16-64; taskbar 24-96; Start pins 32-256, across 100-400% scaling ([construction](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-construction)).
- Transparent background preferred; packaged apps need default, light and dark files plus unplated variants or Windows adds a backplate ([construction](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-construction)).
- Older Win32 guide lists 16, 32, 48, 256 for the .ico ([icons guide](https://learn.microsoft.com/en-us/windows/win32/uxguide/vis-icons)).
- Linux icon sizes were not researched from a source: **unverified**.

### Patterns worth borrowing

- One object with a strong silhouette on a plain or gradient ground (Raycast keycap; Apple and Microsoft both ask for one idea).
- Build from two or three filled, overlapping shapes: this maps onto Apple's layers and still reads as flat on Windows.
- Possible metaphors that avoid ticks and browser windows: adjacent panes of unequal width in the pane colours; a pin or marker dropped on a surface; overlapping lenses. (Recommendation, not sourced.)
- Separate 16px and 24px drawings: fewer shapes, no gradient, heavier strokes.
- Dev/beta build variants of the icon (Raycast).
- Test at 3:1 contrast on both light and dark taskbars; yellows fail on light, reds struggle on dark ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-design)).

### Patterns to avoid

- Pre-rounded or pre-shadowed macOS art (fights the system mask and effects).
- Thin outlines and fine detail (lost at small sizes; Apple and Microsoft both warn).
- Letters or words; miniature screenshots of the UI.
- A design that depends on colour alone to be recognised, since tinted and clear variants remove it.

### Open questions

- Does the mark survive the clear and tinted appearances as a single-colour shape?
- Which toolchain produces the layered macOS icon for an Electron app?
- Is one mark used on all three platforms, or a plated version for macOS and a free silhouette for Windows/Linux?

---

## Sources

- tmux: https://github.com/tmux/tmux/wiki/Getting-Started ; https://man7.org/linux/man-pages/man1/tmux.1.html
- Zellij: https://zellij.dev/documentation/keybinding-presets.html ; https://zellij.dev/tutorials/basic-functionality/ ; https://zellij.dev/documentation/keybindings-modes.html ; https://zellij.dev/documentation/options.html
- i3: https://i3wm.org/docs/userguide.html
- kitty: https://sw.kovidgoyal.net/kitty/layouts/index.html
- which-key.nvim: https://github.com/folke/which-key.nvim
- Vimium: https://github.com/philc/vimium/blob/master/README.md ; https://raw.githubusercontent.com/philc/vimium/master/lib/settings.js
- VS Code: https://code.visualstudio.com/docs/getstarted/userinterface ; https://code.visualstudio.com/docs/configure/custom-layout ; https://code.visualstudio.com/docs/configure/keybindings ; https://code.visualstudio.com/docs/configure/profiles ; https://code.visualstudio.com/docs/copilot/customization/mcp-servers
- Vivaldi: https://help.vivaldi.com/desktop/tabs/tab-tiling/
- Arc: https://resources.arc.net/hc/en-us/articles/19335393146775-Split-View-View-Multiple-Tabs-at-Once ; https://resources.arc.net/hc/en-us/articles/19228064149143-Spaces-Distinct-Browsing-Areas
- Windows Snap: https://support.microsoft.com/en-us/windows/snap-your-windows-885a9b1e-a983-a3b1-16cd-c531795e6241
- Rectangle: https://github.com/rxhanson/Rectangle
- Polypane: https://polypane.app/docs/layouts/ ; https://polypane.app/docs/synced-interactions/ ; https://polypane.app/docs/session-management/ ; https://polypane.app/docs/workspaces/ ; https://polypane.app/press/
- Responsively: https://responsively.app/
- Sizzy: https://sizzy.co/
- Chrome: https://developer.chrome.com/docs/devtools/device-mode ; https://support.google.com/chrome/answer/157179
- Firefox: https://support.mozilla.org/en-US/kb/keyboard-shortcuts-perform-firefox-tasks-quickly
- Electron: https://www.electronjs.org/docs/latest/tutorial/keyboard-shortcuts
- Apple: https://developer.apple.com/design/human-interface-guidelines/app-icons ; https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer ; https://developer.apple.com/documentation/xcode/configuring-your-app-icon ; https://support.apple.com/en-us/102650 ; https://support.apple.com/guide/japanese-input-method/keyboard-shortcuts-jpim10263/mac
- Microsoft: https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-design ; https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-construction ; https://learn.microsoft.com/en-us/windows/win32/uxguide/vis-icons ; https://learn.microsoft.com/en-us/windows/apps/design/input/keyboard-interactions ; https://learn.microsoft.com/en-us/windows/apps/develop/input/access-keys
- 1Password: https://support.1password.com/keyboard-shortcuts/ ; https://www.1password.dev/ssh/agent/security
- Bitwarden: https://bitwarden.com/help/keyboard-shortcuts/
- Slack: https://slack.com/help/articles/201374536-Slack-keyboard-shortcuts
- Postman: https://learning.postman.com/docs/getting-started/importing-and-exporting/importing-data/ ; https://learning.postman.com/docs/getting-started/importing-and-exporting/exporting-data/ ; https://learning.postman.com/docs/sending-requests/variables/variables/ ; https://learning.postman.com/docs/sending-requests/variables/managing-environments/ ; https://learning.postman.com/docs/collaborating-in-postman/using-workspaces/overview/
- Insomnia: https://developer.konghq.com/insomnia/import-export/ ; https://developer.konghq.com/how-to/import-an-api-spec/
- Bruno: https://docs.usebruno.com/introduction/what-is-bruno ; https://docs.usebruno.com/secrets-management/overview ; https://docs.usebruno.com/get-started/import-export-data/export-collections
- Hoppscotch: https://docs.hoppscotch.io/documentation/features/environments
- Obsidian: https://obsidian.md/help/plugins/workspaces
- Linear: https://linear.app/docs/agents-in-linear ; https://linear.app/developers/agents ; https://linear.app/developers/aig ; https://linear.app/brand
- GitHub: https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps ; https://docs.github.com/en/apps/oauth-apps/using-oauth-apps/reviewing-your-authorized-oauth-apps ; https://docs.github.com/en/rest/using-the-rest-api/issue-event-types
- MCP / Claude Desktop: https://modelcontextprotocol.io/docs/develop/connect-local-servers
- Sentry: https://docs.sentry.io/product/issues/issue-details/
- Raycast: https://www.raycast.com/blog/a-fresh-look-and-feel

Not reachable or not usable: Warp brand page (blocked to automated readers); Linear keyboard-shortcuts page, VS Code manage-MCP-servers page, Polypane pane-options and logo blog pages (load errors); Cursor MCP docs (redirected to an unrelated host, not followed); web search returned link lists only, so every claim comes from a page fetched directly.
