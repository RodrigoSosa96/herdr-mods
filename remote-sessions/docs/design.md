# Design notes

What the panel rests on: how Claude Code's Remote Control sessions behave, as tested by hand. Claude
Code's internal files are undocumented: each fact below carries the version it was seen
on, and any of them can change.

## The problem

Sessions started from the Claude app (phone, desktop or web) through `claude remote-control` servers
are child processes of the server, with no terminal of their own. Herdr doesn't show them, and at the
desk there's no direct way to continue one in a terminal.

## Facts (Claude Code 2.1.345 to 2.1.348, December 2026)

- **Registry of live sessions:** `<claude folder>/sessions/<pid>.json`, with `pid`, `sessionId`,
  `bridgeSessionId`, `cwd`, `name`, `status` (`idle` / `busy`), `updatedAt` and `entrypoint`. Remote
  Control sessions have `entrypoint: "sdk-cli"` and their parent process is `claude remote-control`.
  The server also keeps one unused session ready: it shows up only once someone writes to it. Its
  process exits after a few idle seconds while the session stays connected on claude.ai (seen on
  2.1.347), so the registry alone can't tell it runs here.
- **Bridge pointer:** each `claude remote-control` server writes
  `<claude folder>/projects/<folder>/bridge-pointer.json` with `environmentId`, `sessionId`, `pid`,
  `procStart` (on Linux, field 22 of `/proc/<pid>/stat`, as a string), `dir` and `machineId`. Every
  session it hosts has that `environment_id` in the sessions API; terminals with `/remote-control` have
  an empty one. The cloud list leaves out the sessions of an environment whose pointer's `pid` is a live
  `remote-control` process started at `procStart`, so the session kept ready doesn't show as running on
  another computer. Pointers of stopped servers stay on disk and don't count. Without pointers (a
  different version) the list works as before and that session can show up again (seen on 2.1.347
  and 2.1.348).
- **Transcript:** `<claude folder>/projects/<folder>/<sessionId>.jsonl`, one JSON event per line.
  Claude Code writes the conversation's generated title into it as `{"type":"ai-title","aiTitle":…}`,
  again and again as the conversation goes on; the panel shows the last one.
- **Resuming a live remote session splits it.** `claude --resume <id>` while the remote process lives
  gives no warning: two processes write the same file, each ignoring the other.
- **Killing the remote process isn't enough.** The server revives it on the next message from the app,
  and overwrites the local transcript with the cloud copy: what was done in the terminal is lost.
- **Archiving stops it for good.** Archiving the remote session stops its process on the server and
  makes it read-only; it can't be revived. After that, `claude --resume <id>` is the only writer.
- **The resumed terminal registers its own remote session** when `remoteControlAtStartup` is on, so the
  app gets a new entry to continue from. Closing the terminal archives that entry.
- **There's no way to attach a terminal to the original remote session**: `--teleport` makes a local
  copy, and `/remote-control` doesn't let you pick a session.
- **There's no official way for a program to archive one remote session without the Claude login** (checked on
  2.1.347, December 2026): no `claude` command or flag, no control request of the stream-json protocol
  (the Agent SDK's `archiveSession` only marks the local transcript), no public API (the Platform's
  `/v1/sessions` is Managed Agents, and an API key can't see claude.ai sessions). The
  `claude-code-remote` MCP server has `archive_session` and `list_sessions`, but only inside sessions
  Remote Control starts, and a model has to call them; `claude -p`, even with `--remote-control`, doesn't
  get it. Stopping a `claude remote-control --no-create-session-in-dir` with Ctrl+C archives all of that
  server's sessions (documented), which is too blunt for Move.
- **The sessions API with the saved login archives one session.** `POST /v1/sessions/<id>/archive` with
  `claudeAiOauth.accessToken` from `<claude folder>/.credentials.json` and beta `ccr-byoc-2025-07-29`
  turned an idle session `archived` (tested on a throwaway session, December 2026); archiving it again
  answers 2xx. Move against a live child: archived, the process ended within a second. `GET /v1/sessions`
  lists the account's sessions, paged with `after_id`; Remote Control ones have `environment_kind:
  "bridge"` and `connection_status`, and old ones stay listed, disconnected, until archived.
- **Herdr:** a mod lives in `mods/<name>/` (`main.js` and `mod.json`). It can run programs (`exec`), on
  WSL when Herdr's `wsl` setting is on, and open tabs and spaces with `tab.new` / `space.new` (`folder`,
  `argv`, `machine`).

## Shape

- `src/`: all the logic, plain Node with no dependencies. Everything that touches disk, `/proc`, the
  network or other programs gets them as parameters, so tests run against fixtures.
- `bin/remote-sessions`: the CLI the mod calls; JSON out for the panel. It reads local files and the
  process table; only `src/api.mjs` reads the login and goes to the network (`test/offline.test.mjs`).
- `mods/remote-sessions/`: the view only. It calls the CLI, draws the rows, asks for confirmation and
  runs `tab.new` / `space.new`.
- `bin/install.mjs`: copies the mod into Herdr (a copy, because Windows doesn't reliably follow WSL
  symlinks) and puts a launcher on `~/.local/bin`.

### Parent processes

Telling a Remote Control session from an interactive one needs the parent's command line. Linux and
WSL read `/proc/<pid>/stat` and `/proc/<pid>/cmdline`. Windows asks PowerShell once per refresh
(`Get-CimInstance Win32_Process` filtered by the registry's pids and their parents): 1.5 to 2 s.

## Options considered for archiving

- **A. The sessions API with Claude Code's saved login** (chosen, December 2026, by the author, knowing
  the risk). One click, and the cloud list comes back. It uses the person's claude.ai credential from a
  third-party tool; Anthropic's terms say developers "may not collect, store, or intermediate Claude.ai
  credentials or session tokens". So it's said up front in the README and the recipe, kept to one
  module, and can be turned off (`useClaudeLogin: false`), which falls back to B.
- **B. Manual archiving** (the fallback). The panel asks the person to archive the session in the app
  and opens the tab once the process table shows it has stopped. No credential; one manual step. It
  can't tell archiving from the server stopping, which the docs warn about.
- **C. Ask a Remote Control session to do it**, through the `archive_session` tool only those sessions
  have. No credential read here, but it needs a model turn, is slow and needs a session at hand.
- **D. Stop a server started with `--no-create-session-in-dir`**: documented and token-free, but it
  archives every session of that server and leaves the server down.

## Out of scope

- Turning a moved session back into a server session.
- Changing Claude Code's settings or the mods Herdr ships.
- macOS (no `/proc`).

## Risks

- The registry and transcripts are internal: an update can change them. Reading fails to fewer rows,
  never to an error that breaks Herdr.
- The sessions API is undocumented: an update can change it. Archiving then fails with a message and
  nothing opens; the cloud list keeps its last answer.
- With `useClaudeLogin` off, Move waits for the process to end, not for an archive it can't see: if the
  server is only stopped and later restarted, the app could revive the old session.
- Moving a session that is working stops its turn.
