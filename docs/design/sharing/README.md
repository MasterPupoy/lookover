# Import and export

Design exploration for problem 3 of the [backlog brief](../backlog-brief.md). Nothing here is built. Each screen is a PNG plus a static HTML mockup at 1512×920 (laptop: 1366×768). It builds on [workspaces](../workspaces/).

## Recommendation in short

- **One file, `.lookover`,** for a workspace or a folder. Pane setup, saved links, steps and environments are always in it. Notes, screenshots and step results are optional, off or on per export.
- **The file never carries cookies, sessions or passwords,** and both the export and the import dialogs say so in the same words.
- **Import always previews first:** what is inside, where it goes, name conflicts, and which hosts the pages will open on. Nothing opens or changes until the reviewer confirms.
- **Environments, yes.** Links and start URLs are stored as paths; a named environment supplies the base URL. Environments are set on a folder, inherited by its workspaces, exported with them, and editable in the import preview.
- **After import, panes say who to sign in as,** using the pane's context text.

## Screens

| File | State |
| --- | --- |
| `01-export-workspace` | Default: export one workspace. Always-included and optional parts, privacy reminder, file name and size. |
| `02-export-folder-many` | Many items: a folder of 12 workspaces, with a warning that one pane context looks like it holds a secret. |
| `03-import-preview` | Import preview with a name conflict, destination, base URLs and the sender's notes. |
| `04-import-error` | Error: file from a newer version; nothing imported. |
| `05-after-import-sign-in` | After import: one pane already signed in on that host, two showing who to sign in as. |
| `06-environments` | Environments for a folder: names, base URLs, sign-in state per host. |
| `07-empty-library-drop-file` | Empty library with a file being dropped on it. |
| `08-laptop-import-preview` | Laptop width. |

## Flow: export, then import on another machine

Sender

1. Library › workspace or folder menu › Export (`01`, or `02` for a folder).
2. Choose what is optional. Read the reminder that context and notes are exported as written. If a context looks like it contains a secret, the dialog points at it.
3. Save file. Send it by whatever channel the team uses.

Receiver

1. Drop the file on the Library (`07`) or use Import.
2. Preview (`03`): pick the destination folder, resolve "Returned step already exists" (keep both is the default), check or change the base URL, decide whether to take the sender's notes.
3. Import. The first imported workspace opens (`05`). Panes whose host has no session yet show the site's own sign-in page with a strip above it: "Sign in as Approver · approve@harbourline.example.test (from this pane's context)". Panes whose login already exists on that host are simply signed in.
4. The strip disappears once the pane has left the sign-in page.

Other import errors to cover with the same dialog as `04`: not a Lookover file; file damaged or incomplete; file contains no workspaces; more panes in one workspace than the app allows.

## Options considered

- **File format.** One file containing structure plus optional screenshots (recommended; one thing to send) versus a folder of files (better for version control, worse for "send it to a peer"). A folder-on-disk mode for teams that keep scenarios in a repository is a possible later addition.
- **Notes on import.** Imported notes arrive marked as imported and are excluded from "Copy for agent" unless selected, so a peer's old findings are not re-sent by accident (recommended), versus merging them as ordinary findings.
- **Conflicts.** Keep both, replace, skip, per workspace (recommended, with keep both as default because it cannot lose anything) versus always renaming silently (leaves duplicates nobody asked about).
- **Environments.** On the folder and inherited (recommended; one place to change for a set of scenarios) versus per workspace (repetition) versus global (cannot differ between projects).
- **Knowing a pane needs sign-in.** The app cannot see credentials and should not try. It can know that a session has no cookies for the host yet, and that the pane is on a sensitive path (the existing list). Those two facts drive the strip; it is a hint, not a guarantee.

## What to test with users

1. Do senders read the "exported as written" reminder, and does the secret warning catch real mistakes without crying wolf?
2. Is the conflict choice understood without explanation? Does anyone pick Replace and regret it?
3. Do receivers change the base URL in the preview, or import first and look for it afterwards?
4. Is "sign in as …, from this pane's context" enough, or do people expect credentials to come with the file?
5. Switching environment reloads panes: is the warning enough, or should it ask every time?
