# Design brief: tiling, workspaces, sharing, agent access and app icon

Status: open for design exploration. Nothing here is scheduled or built. Product authority stays in [docs/product/intent.md](../product/intent.md) ("Backlog"); this brief explains the problems so design can start before engineering does.

## The product today

Lookover is a desktop app for reviewing live web pages. The reviewer opens several panes of the same site side by side, each logged in as a different role (for example Admin, Auditor, Supplier), clicks elements to leave notes with screenshots, and copies or exports the notes in one batch for a developer or a coding agent.

What exists now (see [the screenshot](../screenshot.png) and the [compact layout mockups](compact-layout/)):

- One app bar: app name, one colour-coded chip per pane, **+ Pane**, inline status, Toolbars and Findings toggles, a More menu.
- Panes in a row, each with a one-row toolbar (role dot, label, context, back/reload, URL, width preset 390/768/1280/Fill, Pick, menu). Panes can be hidden to a dashed chip, resized by dragging, and opened from links.
- A 300px findings rail (collapsible to 44px): search, filters, selection, archive, Copy for agent, Export.
- Shortcuts: Cmd/Ctrl+Shift+F (findings rail), T (app bar), B (pane toolbars).
- Visual language: dark chrome, six role colours in order: blue `#82bdff`, orange `#ffb37a`, violet `#c9b3ff`, green `#7fdcaa`, pink `#ff9fc6`, yellow `#f2d675`.

Planned next, already specified (see intent.md, "Fourth slice", Part 2): a note box anchored next to the picked element instead of a modal; zen mode (all chrome hidden, small floating pill per pane); a layout switch (Columns, Grid, Focus).

## Who it's for

Developers, QA and product people doing the manual part of testing: checking what each role can see and do, walking through scenarios by hand, and handing precise feedback to whoever fixes it. Users are on macOS, Windows and Linux, on laptop screens (1366–1512 wide) as often as on large monitors.

## Constraints design must respect

1. **A pane is a live browser.** Moving a pane in the window's document, or re-creating it, reloads the page and can lose the reviewer's place, form input and scroll position. Every layout change (tiling, switching workspaces, zen) must be achievable by resizing and repositioning panes, never by tearing them down. Panes that are not visible are parked offscreen, still running.
2. **Keys belong to the page while it has focus.** When the reviewer types into a page, every key, including Esc and single letters, must reach the page. Any keyboard layer needs a clear, visible way in and out, and must never swallow keys meant for the page.
3. **Logins live in sessions, not in the app.** The app never sees passwords. Each pane uses a browser session; panes opened from a link share their source's session. A design that implies "save my login" or "share my login" is out of bounds.
4. **Up to 16 panes** per window today.
5. **No accounts, no cloud.** Everything is local files. Sharing means a file someone sends to someone else.

## Problems to design

### 1. Tiling with keyboard-driven modal navigation

Reviewers juggle several panes and want to arrange them quickly, like a tiling window manager, and drive the whole workspace from the keyboard, vim style.

Explore:

- The tiling model: split horizontally/vertically, move a pane to another slot, resize, maximise one pane temporarily, swap two panes. How Columns / Grid / Focus from the planned layout switch become presets of this model (we lean towards replacing the switch with presets).
- The modal model: a "workspace mode" where single keys act on the workspace (move focus between panes, split, close, hide, pick an element, add a note, focus the URL, open the findings rail), and "page mode" where keys go to the page. How the reviewer enters and leaves workspace mode without conflicting with pages (a leader chord? a double tap?), and how the current mode is always obvious.
- Focus indication: which pane is "current", visible at a glance, including in zen mode.
- Discoverability: a key hint overlay or cheat sheet; whether letter hints (as in browser extensions like Vimium) help with picking panes or elements.
- Mouse parity: everything doable by keyboard stays doable by mouse.
- **Opt-in:** keyboard shortcuts, and the modal workspace mode above all, are off by default so testers and QA people who don't use shortcuts never trigger them by accident (and the pages under test keep their own keys). Design where a reviewer turns them on (a Keyboard setting, perhaps a one-time hint), whether modal mode is a separate switch from ordinary shortcuts, and how a reviewer learns the keys once enabled.

### 2. Workspaces and folders

Manual testing is organised around scenarios ("supplier registration, happy path", "approval with a returned step"). Reviewers want to gather what belongs to a scenario in one place and come back to it later.

A workspace would hold: a pane setup (roles, start URLs, colours, widths, layout), saved pages/links for the scenario, and the notes made while working on it. Workspaces nest in folders, like a file tree.

Explore:

- Where the tree lives (a left rail? a switcher like a command palette? both?) without giving back the screen space the compact layout just won.
- Switching workspaces: what the reviewer sees, how fast it feels, what happens to panes that are running (they stay alive offscreen; see constraint 1).
- Saved pages/links: how they differ from a pane's start URL; one click to open a saved link in a specific pane or role.
- Notes per workspace: how the findings rail scopes to the current workspace, and how to see everything across workspaces.
- Scenario steps: whether a workspace can hold a lightweight checklist of manual steps with pass/fail, and how that relates to findings. (Optional; tell us if it earns its place.)
- **Open product question to design both ways:** are logins per workspace (Admin in scenario A is a separate login from Admin in scenario B), or shared per role across workspaces? Show what the reviewer has to understand in each case.

### 3. Import and export, Postman style

Teams want to hand a scenario to a peer: "here's the workspace for the approval flow, open it and you have the same panes, links and steps".

A workspace or a folder exports to one file; a peer imports it. The file carries structure, pane setup, saved links, steps and (optionally) notes. It never carries cookies, sessions or passwords: the peer logs in themselves.

Explore:

- Export choices: with or without notes and screenshots; a whole folder or one workspace.
- Import: preview what's coming in, conflicts with existing workspaces of the same name, where it lands in the tree.
- After import: making it obvious which panes need the reviewer to log in, and with which role (from the pane's context text).
- Environments: the same scenario against different hosts (local, staging, a demo). Whether a workspace has a base URL a peer can change in one place, as Postman's environments do.

### 4. Agent access to findings, with an audit trail

Reviewers want their own coding agent (running outside the app) to read their findings and manage them: pick up an item, create an issue for it or hand it to other agents, then report back. Creating issues and dispatching work is the agent's job; the app only exposes the items and records what the agent did.

First scope is read, write and audit:

- **Read:** the agent lists and filters findings and opens one with its pane context and screenshot.
- **Write:** the agent changes an item's state (for example taken, resolved), attaches a reply or a link (such as the issue it created), archives or restores. The reviewer's own note is never rewritten by an agent.
- **Audit:** every agent action becomes an event on the finding: which agent, when, what changed, before and after.

Explore:

- Connecting and disconnecting an agent: where it lives (More menu? a status in the app bar?), what the reviewer sees while an agent is connected, and how to cut it off at once.
- How agent activity shows on a card and in the rail without noise: a state badge, a link, a reply, an expandable history. Telling "my action" apart from "an agent's action" at a glance.
- Filtering by agent state (taken, resolved) next to today's sent/archived filters, and how these states relate (can a resolved item be unsent?).
- An activity view across all findings: "what did agents do since I last looked".
- Error and conflict cases: an agent changes an item the reviewer is editing; an agent archives something the reviewer still needs.

### 5. App icon and identity

The current icon (`build/icon.png`, `build/icon.svg`) is an engineering placeholder: two role-coloured page panes with a check badge. The checkmark wrongly suggests "tests passed", and the detail is likely lost at 16–32px.

What the icon should say: looking over live web pages side by side, one login per pane, and marking things on them. The name is **Lookover**. Avoid checkmarks or pass/fail symbols, generic browser or compass shapes, and anything resembling existing review tools such as Onlook or Agentation. The role palette and dark chrome are available but not required.

Where it must work:

- **macOS:** Dock, Finder, DMG window; follow Apple's current app-icon grid (1024 canvas, standard rounded-square margin).
- **Windows:** taskbar, Start menu, installer, desktop shortcut, down to 16px.
- **Linux:** application menus at 48–512px.
- Recognisable at 16 and 32px; provide simplified small-size versions if the master does not hold up.

Deliverables:

1. Master SVG and a 1024×1024 PNG (they replace `build/icon.svg` and `build/icon.png`; the build derives the macOS and Windows formats).
2. Hand-tuned 16, 32 and 48px PNGs where the master loses detail.
3. A one-colour variant for a future menu-bar/tray icon and favicon.
4. A wordmark (icon plus "Lookover") for the README.
5. A 1280×640 social preview image for the GitHub repository.
6. A short concept note with two or three alternatives considered.

Rights: the repository is public under the MIT license. The icon must be original work, and the designer agrees it is released under the repository's license (or names other terms up front).

## What we'd like back

For problems 1–4:

- Flows for the main tasks (arrange panes by keyboard; create a workspace from the current panes; switch workspaces; export, then import on another machine; connect an agent, review what it did, disconnect it).
- Key screens and states as PNG plus a static HTML mockup, the same format as [compact-layout](compact-layout/): default, empty, error, many items (16 panes, 50 workspaces), and the laptop-width case.
- For tiling: a complete key map for workspace mode, with how the mode is entered, left and displayed.
- A short note per problem with the options you considered, what you recommend, and what you'd test with users.

For problem 5, the deliverables listed in its section.

Use neutral demo data (`app.example.test`, `*.example.test` emails, made-up organisation names). Page content inside panes can be a stand-in.

## Out of scope

Accounts or cloud sync, real-time collaboration, saving or sharing logins, running tests automatically, an AI agent inside the app, and agents controlling pages or reading logins.
