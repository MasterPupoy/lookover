# Workspaces and folders

Design exploration for problem 2 of the [backlog brief](../backlog-brief.md). Nothing here is built. Each screen is a PNG plus a static HTML mockup at 1512×920 (laptop: 1366×768).

## Recommendation in short

- **Both a switcher and a drawer, neither permanent.** The app name in the app bar becomes the workspace name. Clicking it, Cmd/Ctrl+P, or Space in workspace mode opens a switcher (search, running, recent, all). A Library drawer with the folder tree opens over the panes for organising and closes again. Cost in screen space when closed: zero.
- **Switching parks, never closes.** The panes of the workspace you leave stay alive offscreen; coming back is instant and nothing is lost. The 16-pane limit becomes a budget of running panes across workspaces; when it is full, the app asks which workspace to put to sleep.
- **Saved links are bookmarks for the scenario.** A pane has one start URL; a workspace has many links, each openable in the current pane or in a specific role with one click.
- **The findings rail scopes to the current workspace,** with a scope chip to see all workspaces grouped.
- **Steps earn their place,** as a second tab in the rail: a checklist with pass, fail and to do, where a failed step links to the finding that explains it. They are what makes an exported scenario useful to a peer.
- **Logins: shared per role, with a per-pane opt-out** (option A below).

## Screens

| File | State |
| --- | --- |
| `01-library-drawer` | Default. Workspace name in the app bar; Library drawer open with folders, workspaces, running markers and the current workspace's saved links with open-in-role buttons. |
| `02-switcher-50-workspaces` | Many items: switcher over 50 workspaces, running ones first. |
| `03-create-from-current-panes` | Save the open panes as a workspace: what is captured and what is not. |
| `04-switching-workspace` | Just after switching: one pane waking from sleep, the previous workspace still running. |
| `05-rail-steps` | Steps tab in the rail, one step failed and linked to a finding. |
| `06-rail-all-workspaces` | Findings across all workspaces, grouped. |
| `07-logins-option-a-shared-per-role` | Option A: choosing a login when adding a pane. |
| `08-logins-option-b-per-workspace` | Option B: a new workspace where every pane needs signing in. |
| `09-empty-library` | Empty: no workspaces yet, three unsaved panes. |
| `10-laptop-library-drawer` | Laptop width. |
| `11-error-pane-limit` | Error: 16 panes already running; choose a workspace to put to sleep. |
| `12-manage-workspace-menu` | Managing: a workspace's menu (open, rename, duplicate, move to folder, export, sleep, delete). |
| `13-manage-move-and-new-folder` | Managing: dragging a workspace into another folder, and naming a new subfolder inline. |
| `14-folder-overview` | A folder used as a test run: its scenarios with step progress, findings and status, and "Duplicate folder for the next release". |
| `15-delete-workspace` | Deleting a workspace: what is removed, what happens to its notes, and that logins are untouched. |
| `20` to `25` (`use-1` … `use-6`) | Walkthrough of one way to use folders: a release check from picking a scenario to handing over the folder's findings. See "Flow: a release check" below. |

## Flows

**Create a workspace from the current panes**

1. Click the workspace name (it reads "Unsaved panes") or open the Library and choose "Save current panes as a workspace" (`09`).
2. Name it and pick a folder (`03`). The dialog lists what is saved: panes with role, colour, context, width and layout; optionally the current pages as start URLs and as saved links; optionally today's unsent findings.
3. Save. The app bar shows `Approvals / Returned step`. Nothing reloads.

**Switch workspaces**

1. Cmd/Ctrl+P, or Space in workspace mode (`02`). Type a few letters, Enter.
2. The current workspace's panes are parked offscreen and keep running. The target's panes move in. If they were running, this is instant. If the workspace was asleep, each pane shows "Waking…" and reopens at its last URL (`04`).
3. The status line says what happened to the workspace left behind. The rail now shows the new workspace's findings and steps.
4. If the running-pane budget is full, the switch stops at `11` first.

**A release check, using a folder as the test run**

1. `20`: open the folder `Smoke checks / Release 4.2`. It lists six scenarios, none run. Open the first.
2. `21`: the scenario's panes come up, signed in, with its steps in the rail. Each step names the role and saved link to use.
3. `22`: a step fails. Mark it failed, pick the element, write the note; the note is linked to the step.
4. `23`: all steps marked. The rail offers the next scenario in the folder.
5. `24`: the folder overview shows one scenario done with a failed step.
6. `25`: at the end, the findings rail is scoped to the folder and everything is handed over at once.

For the next release, "Duplicate folder for the next release" copies the panes, links and steps into `Release 4.3` with results and notes empty.

## The login question, both ways

| | A · Shared per role (recommended) | B · Per workspace |
| --- | --- | --- |
| What a login is | A named browser session, for example "Admin login", used by any pane in any workspace that picks it. | Each workspace's panes have their own sessions. |
| What the reviewer must understand | Admin here is the same signed-in Admin as in other workspaces: an action in one shows up in the others. The pane settings say how many workspaces use the login (`07`). | Every new workspace starts signed out in every pane (`08`). Nothing done in one workspace affects another. |
| Cost | Scenarios can interfere through shared state (a cart, a draft, a changed setting). | With 50 workspaces and three roles, about 150 sign-ins, repeated whenever sessions expire. |
| Fits | The common case: the same few test accounts across many scenarios. | Scenarios that need different accounts for the same role, or strict isolation. |

Recommendation: A as the default, with "a separate login, only for this pane" available where a scenario needs isolation. That covers B's use without B's cost. Wording stays on "login" and "signed in"; nothing in the app says it saves or shares a password, because it does neither (constraint 3).

## Options considered

- **Where the tree lives.** Permanent left rail (costs 240–300px, undoing the compact layout) versus switcher only (fast but no place to organise or see folders) versus switcher plus on-demand drawer (recommended). On very wide monitors the drawer could be pinned; that is a later option, not the default.
- **What happens to running panes on switch.** Keep running (recommended; honours constraint 1) versus close and reload on return (loses place and form input) versus ask every time (too much friction).
- **Sleep.** Needed because of the 16-pane limit. Sleeping is explicit and explained: logins, layout, links and notes stay; unsaved form input and scroll position are lost.
- **Steps.** In the rail as a tab (recommended; visible next to the panes while testing) versus in the drawer (hidden while working) versus not at all.

## What to test with users

1. Do people find the switcher from the workspace name alone, or do they look for a sidebar?
2. Is "running" versus "asleep" understood, and does the sleep warning prevent surprise at lost form input?
3. Option A: does anyone get caught by shared state between scenarios? Option B: how many sign-ins before people give up?
4. Saved links: do people use the open-in-role buttons, or just click the link?
5. Steps: do reviewers keep them up to date, and does a failed step linking to a finding match how they report problems?
