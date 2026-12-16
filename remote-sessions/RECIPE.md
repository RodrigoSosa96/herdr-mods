# Remote sessions

Sessions you start from your phone with Claude Code's Remote Control run on your computer, but no
terminal shows them: you can't see what they're doing, or pick one up when you sit down at your desk.
This panel lists them in Herdr's sidebar with their title and status, lets you watch one live, and moves
one into a Herdr tab in one click: it archives the remote session and resumes the same conversation in
a real terminal. It also lists your sessions running in the cloud or on your other computers.

**It uses the Claude login.** To archive and to list the cloud it reads Claude Code's saved claude.ai
login and calls Anthropic's sessions API, and Anthropic's terms say developers "may not collect, store,
or intermediate Claude.ai credentials or session tokens"
([source](https://code.claude.com/docs/en/legal-and-compliance.md#authentication-and-credential-use)):
tell the person before installing (see Watch out). With `"useClaudeLogin": false` it reads local files
only and you archive in the Claude app.

The panel shows the Remote Control sessions running on this computer (`claude remote-control`, started
from the Claude app on a phone, the desktop or the web) with their title, folder, status and age.
**Watch** opens a read-only tab that follows one live. **Move** archives the session and, as soon as its
process stops, resumes it with `claude --resume`. **In the cloud** lists the account's other sessions,
to open on claude.ai or archive. The panel is only the view: a small Node CLI from the same repo does
the work.

![Remote sessions](preview.png)

## What you see

- A panel docked on the left (280 px) titled `REMOTE SESSIONS` with the count and a ↻ button, or a
  sidebar section with the same header as Spaces and Agents when its block has `"docked": true`.
- One row per live Remote Control session: the title first (the one Claude Code generated for the
  conversation), then a small dim line with the session's local name, the last two parts of its folder,
  `idle` or `working`, and the age (`now`, `4 min ago`, `2 h ago`). On the right, a 7 px dot: `ansi2`
  when idle, `dim` when unknown, or the sidebar's spinning ring when working.
- A click opens the row (`raised` background) with **Watch** on the left and **Move to Herdr** (`solid`)
  on the right. Escape or a click outside closes it.
- An open row also has **Archive** (red `Archive?` / `Stop and archive?` on the first click, archives on
  the second). After Move or Archive the row shows `Archiving…` until the CLI answers.
- **In the cloud**, under the list with the same header style and a count: one row per unarchived session
  of the account that doesn't run here (title, `needs you` when it waits for an answer, `another
  computer` for Remote Control elsewhere, state, age). Open: **Archive** and **Open** (`cx.open_url`,
  claude.ai addresses only). A failed refresh keeps the last list with `Not updated: <why>`.
- With `useClaudeLogin` off: no Archive, no cloud list, and after Move the row says `Archive this session
  in the Claude app. It opens here as soon as it stops.` with a **Cancel** button.
- Empty: `No remote sessions.` A failed refresh keeps the last rows with a dim `Not updated: <why>` on
  top; with no good read yet, the reason in red.
- Docked in a sidebar folded to a rail (under 160 px): one dot per session, with the name in the tooltip.
- English or Spanish (`lang` prop, or the CLI's language from its config or the system locale).

## How it behaves

- Not tied to Herdr's agent status: these sessions have no terminal in Herdr until moved.
- Refreshes every 5 s while the window is visible, never two at once. ↻ refreshes now.
- The list comes from `remote-sessions list --json`: the CLI reads Claude Code's session registry
  (`~/.claude/sessions/*.json`) and keeps the `sdk-cli` sessions whose parent process is
  `claude remote-control` (via `/proc`, or one PowerShell query on Windows). The ready session each
  server keeps and nobody has used isn't shown. The title is the last `ai-title` line of the session's
  transcript (`~/.claude/projects/<folder>/<sessionId>.jsonl`), reading at most 256 KB from each end.
- **Move**: `remote-sessions move <id>` archives the session (`POST /v1/sessions/<bridgeSessionId>/archive`
  with the saved login), waits up to 20 s for its process to end and answers `{ cwd, argv }`; the panel
  opens `argv` (`claude --resume <id>`) with `tab.new` in the space whose folder is `cwd`, or `space.new`
  if there's none. Resuming while the process lives would split the conversation, and killing it isn't
  enough (the server revives it). A failed archive answers `{ ok: false, reason, detail }`: a
  notification, nothing opens. With `useClaudeLogin` off it waits up to 10 minutes for the person to
  archive it in the app; **Cancel** stops waiting and a late answer is ignored.
- **Archive**: `remote-sessions archive <id>` takes a live local session (its `sessionId`) or a cloud one
  (its `session_…` id), only if the lists show it.
- **In the cloud**: `list --json` adds `cloud` and `cloudError`. The CLI pages `GET /v1/sessions`, keeps
  unarchived sessions with no live process here and not hosted by a `claude remote-control` server running
  here (the server's `bridge-pointer.json`, so its idle ready session doesn't count as another computer),
  drops disconnected Remote Control records, caches them 30 s in `~/.cache/remote-sessions/cloud.json`
  and, after a failure, waits 30 s before asking again.
  ↻ skips the cache (`--fresh`).
- **Watch**: a `tab.new` named `Watch · <name>` running `remote-sessions watch <id>`, which prints the
  end of the transcript and follows it; a second Watch on the same session goes to that tab.
- The CLI runs through `sh -c 'exec "$HOME/.local/bin/remote-sessions" …'`, or `cmd.exe /d /c
  %USERPROFILE%\.local\bin\remote-sessions.cmd` when Herdr runs on Windows without WSL. The `cli` prop
  overrides the path; `machine` runs it on a machine from `hc machine ls`.

## Built from

- `mods/remote-sessions/main.js`: the View. State: rows, the open row, the sessions waiting to be
  archived. Calls `exec`, `spaces`, `panes`, `run("tab.new" | "space.new" | "tab.select" | "pane.focus")`,
  `notify`, `theme`, `layout` (to see the rail), `settings().wsl`, `window().platform`, `home`, `props`.
  Texts in one `STRINGS` object, `en` and `es`.
- `mods/remote-sessions/mod.json`: `place: left`, `size: 280`, a palette entry.
- The CLI, which the gallery installer doesn't copy: clone the repo and, in its `remote-sessions`
  folder, run `node bin/install.mjs --cli-only` (Node 24, no dependencies). It writes the launcher
  `~/.local/bin/remote-sessions` pinned to that Node; `remote-sessions doctor` shows where it looks for
  everything. Its logic is in `src/` (`config`, `procs`, `sessions`, `move`, `activity`, `watch`,
  `cloud`, and `api`, the only module that reads the login and goes to the network), with tests in
  `test/`.
- Sidebar section, optional: clone `main` and add as the last child of `sidebar-lists`:

  ```json
  { "id": "remote-sessions", "type": "block", "size": { "weight": 1 }, "min": 60,
    "content": { "mod": "remote-sessions", "props": { "docked": true } } }
  ```

## Watch out

- **Reads Claude Code's saved claude.ai login** (`claudeAiOauth.accessToken` in
  `~/.claude/.credentials.json`; `%USERPROFILE%\.claude\.credentials.json` on Windows; on macOS it's in
  the Keychain, unsupported) and sends it to `api.anthropic.com`'s undocumented sessions endpoints. Only
  `src/api.mjs` does, and it never prints, logs, caches or refreshes it (`test/offline.test.mjs` fails
  otherwise). Anthropic's terms say developers "may not collect, store, or intermediate Claude.ai
  credentials or session tokens"
  ([source](https://code.claude.com/docs/en/legal-and-compliance.md#authentication-and-credential-use)):
  **tell the person before installing**, and offer `"useClaudeLogin": false` (local files only, manual
  archiving). Besides the Claude app, there's no official way for a program to archive one session.
- **Reads Claude Code's internal, undocumented files**: the session registry and the transcripts under
  `~/.claude/projects` (read-only; seen on Claude Code 2.1.345 to 2.1.347). An update can change them;
  unknown or broken files give fewer rows, never an error.
- **Runs programs**: the CLI; on Windows, PowerShell for parent processes. Tell the person before
  installing.
- **The sessions API is undocumented** (beta `ccr-byoc-2025-07-29`): an update can change it, and then
  Archive and Move fail with a message and the cloud list shows `Not updated`. An expired login asks to
  open `claude` once.
- **With `useClaudeLogin` off, archiving is manual** and Move can't tell archiving from the server
  stopping: it opens the tab once the process ends. If the server was only stopped and later restarted, a
  message from the app could revive the old session.
- **Needs the CLI**: the mod alone shows `Couldn't read the sessions`. Herdr starts programs without the
  interactive shell's PATH, hence the full path to the launcher; after changing Node versions, run the
  installer again.
- **Settings go in the config file, not the shell profile**: `~/.config/remote-sessions/config.json`
  (Windows: `%APPDATA%\remote-sessions\config.json`), keys `claudeDir`, `language` and `useClaudeLogin`. A variable
  exported in `.bashrc` doesn't reach the CLI that Herdr starts.
- With Herdr's `wsl` setting, the CLI runs inside WSL, where Claude Code runs; install it there.
- Linux, WSL and Windows. Not macOS (no `/proc`). Native Windows is covered by tests and a real
  PowerShell run, not yet by the whole flow.

## Done when

- `npm test` passes, `npm run typecheck` gives no errors, and `herdr-app check mods/remote-sessions`
  passes.
- `remote-sessions doctor` finds the Claude folder, the registry, the conversations and the login file.
- With a `claude remote-control` server running and one session used from the app, the panel lists it
  with its title within 5 s, and its status changes to `working` while it answers.
- Watch opens a tab that shows the conversation and follows new messages.
- Move shows `Archiving…` and opens `claude --resume` in the folder's space within a few seconds, with the
  conversation whole; the session shows as archived on claude.ai, and writing in the app's new entry
  reaches that terminal.
- A session of the account running elsewhere shows under In the cloud; Open takes you to it on
  claude.ai and Archive (two clicks) takes it off the list.
- With `"useClaudeLogin": false`: no cloud list, and Move waits for the archive in the app (Cancel leaves
  everything as it was).
- In Spanish with `"lang": "es"`.
