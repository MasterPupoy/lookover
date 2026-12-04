# Agent access to findings, with an audit trail

Design exploration for problem 4 of the [backlog brief](../backlog-brief.md). Nothing here is built. Each screen is a PNG plus a static HTML mockup at 1512×920 (laptop: 1366×768).

## Recommendation in short

- **Connecting lives in More › Agents; being connected shows in the app bar.** With no agent connected there is nothing extra on screen. With one or more, a "◆ 1 agent" chip appears next to Toolbars. It opens a list of connected agents with **Disconnect now** on each and **Disconnect all**.
- **The reviewer approves each agent the first time it connects,** seeing its name, program and what it may do. Two permission levels: read only, or read and manage. "Ask me before an agent archives" is a separate switch.
- **One line of states:** Not sent → Sent → Taken → Resolved, with Archived separate. An agent reading an item through the connection counts as Sent. So a resolved item is never unsent, and "Copy for agent" keeps working as before for people who do not connect anything.
- **Agent actions look different from the reviewer's at a glance:** a ◆ and the agent's name in a monospace tag, versus a plain "You". Shape and wording carry it, not colour.
- **Every agent action is an event on the finding,** shown as a collapsed "History (4)" on the card, and gathered in an activity view that opens on "since you last looked".
- **The reviewer's note is never changed by an agent,** and the interface says so where it matters.

## Screens

| File | State |
| --- | --- |
| `01-connected-default` | Default: one agent connected. Cards show Taken and Resolved, the agent's reply and link, and a line for an item the agent archived with Restore. |
| `02-connect-empty` | Empty: no agent connected. Permission level, the config to add to an agent, and what agents never get. |
| `03-approve-connection` | An agent asks to connect; the reviewer allows, allows read only, or refuses. |
| `04-agents-popover-disconnect` | Connected agents, pause changes, disconnect one or all. |
| `05-card-history` | History expanded on a card: who, when, what changed, before and after. |
| `06-activity-many` | Many items: activity across all findings, 18 events, with Reopen, Take back and Restore on each. |
| `07-conflict-while-editing` | Conflict: an agent resolved the item while the reviewer was editing its note. |
| `08-error-agent-lost` | Error: an agent dropped out holding two taken items. |
| `09-laptop-connected` | Laptop width. |

## Flow: connect an agent, review what it did, disconnect it

1. More › Agents (`02`). Choose read only or read and manage. Copy the config into the agent's settings.
2. The agent starts and asks to connect. The app shows `03`; the reviewer allows it. The ◆ chip appears in the app bar.
3. The reviewer keeps reviewing. As the agent works, cards change state (`01`). Nothing pops up; a single line at the top of the rail counts "agent changes since you last looked".
4. Review: click that line for the activity view (`06`), or open History on one card (`05`). Reopen, Take back and Restore undo an agent's change and are recorded as the reviewer's own events.
5. Disconnect: click the ◆ chip, then Disconnect now (`04`). The chip disappears; the status line says how many changes the agent made. Items it had taken can be released back to Sent.

## Options considered

- **Where connection status lives.** A chip that exists only while an agent is connected (recommended; no cost otherwise, and the cut-off is two clicks from anywhere) versus only inside the More menu (too hidden for something that can change your data) versus a permanent indicator (space spent on nothing for most users).
- **States.** One line, with reading through the connection counting as Sent (recommended) versus a separate agent state beside sent/archived (two axes produce combinations such as "resolved but unsent" that mean nothing to the reviewer).
- **Showing agent activity.** State badge plus one line plus collapsed history (recommended) versus every event inline on the card (noise) versus a separate activity screen only (the card would not show why its state changed).
- **Archiving by agents.** Allowed but visible and one click to restore, with an "ask me first" switch (recommended), versus never allowed (agents cannot clean up), versus silent.
- **Conflict while editing.** Never interrupt typing. The note box gains a banner and the save buttons spell out both outcomes (`07`). The note itself cannot conflict, because agents cannot write notes.
- **Reopening.** Reviewer can reopen a resolved item; it returns to Sent with the history kept, so an agent can take it again.

## What to test with users

1. Is "Taken" understood as "an agent is working on this", and "Take back" as its undo?
2. Do people notice the ◆ chip and know it is where to cut an agent off?
3. Is the "since you last looked" line enough, or do people want a notification when an agent resolves something?
4. Read and manage as the default permission: comfortable, or should read only be the default?
5. Does the history's before → after wording answer "why is this item in this state" without opening the activity view?

Open for product: whether agents may create findings (not designed here), and how this maps onto workspaces (the activity view would gain a workspace filter; the scope chip from the [workspaces](../workspaces/) rail applies).
