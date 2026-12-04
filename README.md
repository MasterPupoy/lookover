# Lookover

A small desktop workspace for reviewing live web pages with coding agents.

- Arrange live panes with splits, drag-and-drop, and Columns, Grid and Focus presets. Each independently added pane has its own persistent login session.
- Keep pane layouts, bookmarks and findings in named workspaces and nested folders. Switch from the workspace name without reloading open pages.
- Click an element to capture page context, a selector and an outlined screenshot, then annotate it in a note box beside the element.
- Add general notes, filter and select findings, then batch-copy Markdown or export JSON, Markdown and PNGs for a workspace or folder.
- Connect a local coding agent to one workspace or folder, and review what it reads or changes in finding history.
- Resize tiles, park panes offscreen without reloading, and maximise a pane without losing the layout behind it.
- Use zen mode for more page space while keeping Pick and findings actions within reach. App-wide keyboard shortcuts are optional and off by default.
- Enable Workspace mode separately to arrange live panes with vim-style keys. Cmd/Ctrl+J (rebindable) or F6 enters; Space opens the workspace switcher, `?` opens the key map, `g` jumps to a pane, and Esc returns to the page. Element picking by letter is another opt-in.

![Two role sessions and screenshot findings in the synthetic review fixture](docs/screenshot.png)

## Download

Get the latest build from [GitHub Releases](https://github.com/odjhey/lookover/releases).

| Platform | Choose |
| --- | --- |
| macOS, Apple silicon | `*-mac-arm64.dmg` (or `.zip`) |
| macOS, Intel | `*-mac-x64.dmg` (or `.zip`) |
| Windows, x64 | `*-windows-x64-setup.exe` to install, or `*-windows-x64-portable.exe` |
| Linux, x64 | `*-linux-x86_64.AppImage`, or `*-linux-amd64.deb` for Debian/Ubuntu |

### First launch

These builds have **no trusted publisher signature or macOS notarization**. Download only from this repository's releases.

- **macOS:** open the DMG and drag the app to Applications, or unzip it there. Right-click the app and choose **Open**. If Gatekeeper reports damage or still blocks it, after checking the download source run `xattr -cr /Applications/Lookover.app`, then open it again. macOS bundles are ad-hoc signed, not Developer ID signed.
- **Windows:** on SmartScreen choose **More info → Run anyway** if you trust the download.
- **Linux:** run `chmod +x ./<download>.AppImage`, then execute it. AppImages may require your distribution's FUSE compatibility package. Alternatively install the Debian package with `sudo apt install ./<download>.deb`. Do not disable Chromium's sandbox to work around an unsupported host.

Choose **+ Pane**, enter a role label and a web app URL, then sign in inside that pane. Add another pane for a separate login. Link-opened panes and duplicated workspace panes share their source pane's login. Click the workspace name to switch or open the Library. Use **Pick** to capture findings, then **Copy for agent** or **Export** when ready. See [local use](docs/local-use.md) for workspaces, shortcuts and storage.

## Connect an agent

With Lookover running, open **More → Agents** and copy the MCP config into a local client's settings. Use a client that supports Streamable HTTP and custom headers. Client config formats vary; this is the common `mcpServers` shape:

```json
{
  "mcpServers": {
    "lookover": {
      "type": "http",
      "url": "http://127.0.0.1:43100/mcp",
      "headers": { "Authorization": "Bearer <LOOKOVER_SECRET>" }
    }
  }
}
```

Replace the example URL and secret with those from the app. On connect, check the client name and program it reports, choose a workspace or folder, then **Allow**, **Allow read only**, or **Refuse**. Agents cannot read anything before approval. The ◆ chip lists connected agents and lets you pause management actions or disconnect one or all. Reconnecting requires fresh approval.

From a source checkout with `bun install` done, copy the CLI settings from the same dialog. Set the URL and secret in your shell, and point `LOOKOVER_SESSION_FILE` at a file in an existing private directory to reuse the approval across commands:

```sh
bun run lookover list --status sent
bun run lookover show "$FINDING_ID" --png
bun run lookover take "$FINDING_ID"
bun run lookover resolve "$FINDING_ID" --reply "Fixed the example form" --link https://app.example.test/issues/42
bun run lookover activity --cursor 0
```

The CLI prints JSON. Also available: `release`, `archive`, and `--help`. The CLI is not installed by desktop installers. See [local use](docs/local-use.md#agent-access) for permissions, tool arguments and activity cursors.

## Data and privacy

Data stays on your computer: pane settings, browser sessions, `state.json`, `agent-access.json`, `captures/` and `exports/` live under:

| OS | Default directory |
| --- | --- |
| macOS | `~/Library/Application Support/Lookover/` |
| Windows | `%APPDATA%/Lookover/` |
| Linux | `${XDG_CONFIG_HOME:-~/.config}/Lookover/` |

The app has **no telemetry and makes no outbound network calls of its own**; the web pages you open make their normal requests. Local MCP listens only on `127.0.0.1` while Lookover runs. The app has no cloud account, built-in agent or automatic updater. Guests have no Node integration, are blocked from the MCP endpoint, and are denied browser permissions. Sign in directly on the target page; never put credentials in a URL, note or pane context.

Sensitive paths skip screenshots and element text/attributes by default, including login, MFA and recovery pages. Other captures and copied/exported content can still contain private application data: review it before sharing. Removing a pane or workspace does not erase its browser session. Deleting a finding does not delete previous exports. To erase everything, quit the app and remove its data directory.

An approved agent receives only in-scope findings: reviewer notes, selected capture context and eligible PNGs, plus state and activity. It does not get cookies, credentials, site storage, live page access, or input values. New captures mask form controls and embedded frames; older PNGs are not served over MCP. Sensitive-path findings are shared without page details or imagery. A PNG can still show other visible page content and an agent can retain what it receives, so approve only trusted local clients. Keep the connection secret private; rotate it from **More → Agents** if exposed.

For disposable development or packaged-app runs, set `REVIEW_USER_DATA` to an absolute temporary directory. Never share one directory between running instances. This is a clean product-name cutover; existing development data under the old app name is not moved automatically.

## Build from source

Install [Bun](https://bun.sh) (the pinned version is in `package.json`) and clone this repository. Node.js LTS is also required by the Electron tooling. On Linux, install Electron's system runtime libraries for your distribution.

```sh
bun install --frozen-lockfile
bun run dev
```

Checks and local packaging:

```sh
bun run typecheck
bun run test
bun run build
bun run e2e   # local fixture and temporary user data; requires a desktop session
bun run dist # current OS (and native architecture on macOS)
# For just the local Apple-silicon build:
bun run dist --mac --arm64
# Both macOS architectures:
bun run dist --mac --arm64 --x64
```

`out/` and `dist/` are ignored. `electron-builder.yml` owns platform targets, icon paths, ad-hoc signing and the output allowlist. Production dependencies (Zod and the official MCP SDK) are packaged with the app; build/test tooling is not. The app uses the [L of tiles icon](docs/design/app-icon/README.md#adopting-it). To regenerate its platform assets from the SVG sources, run `sh build/generate-icons.sh`.

## Release process

1. Bump `version` in `package.json` and run `bun install` to refresh `bun.lock`.
2. Run the checks above and commit the version change on `main`.
3. Create `git tag vX.Y.Z` matching that version, then `git push origin main` and `git push origin vX.Y.Z`.

CI checks pushes to `main` and pull requests on Ubuntu. A `v*` tag first verifies the package version, then packages macOS arm64/x64, Windows x64 and Linux x64. Only after every build succeeds does one final job create a GitHub Release with all installers/archives and generated notes. No signing credentials are required. Signing/notarization, auto-update and CI end-to-end tests are intentionally out of scope.

## License

[MIT](LICENSE), copyright Odelon Jhey Pacalso.
