# Remote sessions for Herdr

Sessions you start from your phone with Claude Code's
[Remote Control](https://code.claude.com/docs/en/remote-control) run on your computer, but no terminal
shows them: you can't see what they're doing, or pick one up when you sit down at your desk. This
[Herdr desktop](https://herdr.dev) panel lists them in the sidebar with their title and status, lets you
watch one live, and moves one into a Herdr tab in one click: it archives the remote session and resumes
the same conversation in a real terminal. It also lists your sessions running in the cloud or on your
other computers.

**It uses the Claude login.** To archive and to list the cloud it reads Claude Code's saved claude.ai
login and calls Anthropic's sessions API, and Anthropic's terms say developers "may not collect, store,
or intermediate Claude.ai credentials or session tokens":
[read the risk](#the-claude-login-read-this-first) before installing. With `"useClaudeLogin": false` it
reads local files only and you archive in the Claude app.

![Remote sessions](preview.png)

- **Watch**: opens a read-only tab that follows the conversation live. It doesn't stop or move anything.
- **Move to Herdr**: one click. It archives the session (with Claude Code's saved login, see
  [The Claude login](#the-claude-login-read-this-first)), waits for its process to stop and resumes it in
  a tab of the right space with `claude --resume <id>`: same conversation, same id.
- **Archive**: archives a session without opening it here (asks for a second click).
- **In the cloud**: the account's sessions that don't run on this computer (Claude Code on the web, Remote
  Control on another machine), with their state. **Open** takes you to claude.ai; **Archive** archives it.

> Unofficial. Not made, endorsed or supported by Anthropic or by Herdr.

One of the mods in [herdr-mods](../README.md).

## What it touches

- **It uses your Claude login.** To archive and to list the cloud sessions it reads the access token
  Claude Code saved when you signed in, and calls Anthropic's sessions API with it. Read
  [The Claude login](#the-claude-login-read-this-first) before installing. Turn it off with
  `"useClaudeLogin": false` and it goes back to local files only (you archive in the Claude app).

- **It reads Claude Code's internal files**, read-only: the session registry
  (`<claude folder>/sessions/*.json`) and the conversation files
  (`<claude folder>/projects/…/*.jsonl`), for the status, the title and Watch. They are undocumented:
  if a Claude Code update changes them, the panel shows fewer rows instead of breaking.
- **It reads the process table**, to tell Remote Control sessions from the rest: `/proc` on Linux, one
  PowerShell query on Windows.
- **It runs programs**: the `remote-sessions` CLI, and on Windows PowerShell.
- **It keeps a small cache** of the cloud list (titles and states, never the token) in
  `~/.cache/remote-sessions/cloud.json` (`%LOCALAPPDATA%\remote-sessions\cloud.json` on Windows).

## The Claude login (read this first)

**Where it is.** Claude Code keeps your claude.ai login in a file, `claudeAiOauth.accessToken` inside:

| System | Where | Here |
|---|---|---|
| Linux and WSL | `~/.claude/.credentials.json` (mode `0600`) | used; in WSL, the one in the Linux home |
| Windows | `%USERPROFILE%\.claude\.credentials.json` | used |
| macOS | the macOS Keychain (`~/.claude/.credentials.json` only if the Keychain refused the write) | not supported (no `/proc`) |

With `CLAUDE_CONFIG_DIR` (or `claudeDir` in the config file) the file is in that folder. Source:
[Claude Code, Authentication](https://code.claude.com/docs/en/authentication.md).

**What this does with it.** Only `src/api.mjs` reads it (a test fails if anything else does), on each
archive or cloud refresh, and sends it only to `https://api.anthropic.com`, to the same sessions
endpoints the Claude apps use (`/v1/sessions`, beta `ccr-byoc-2025-07-29`). It never prints, logs or
caches it, and never uses the refresh token: when the access token expires, the panel says so and
opening `claude` once renews it. Those endpoints are undocumented: an update can change them, and then
archiving fails with a message instead of breaking anything.

**The risk.** Anthropic's terms for Claude Code say:

> Developers building products or services that interact with Claude's capabilities […] should use API
> key authentication […]. Anthropic does not permit third-party developers to offer Claude.ai login into
> their own applications […]. Moreover, developers may not collect, store, or intermediate Claude.ai
> credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own
> flow. […] Anthropic reserves the right to take measures to enforce these restrictions and may do so
> without prior notice.

([Legal and compliance, Authentication and credential use](https://code.claude.com/docs/en/legal-and-compliance.md#authentication-and-credential-use))

This tool is a third-party program that reads that token. Besides the Claude app itself, there's no
official way for a program to archive one Remote Control session: no `claude` command, flag, SDK call
or public API does it. Decide for
yourself whether to use it. If you'd rather not, set `"useClaudeLogin": false`: the token is never read,
nothing goes to the network, the cloud list disappears, and Move waits for you to archive the session
in the Claude app.

## Requirements

- Herdr desktop.
- Claude Code with Remote Control (`claude remote-control`).
- Node.js 24 or newer on the machine where Claude Code runs.
- Linux, Windows, or Windows with Herdr's WSL setting (Claude Code inside WSL).

Built and used on Windows 11 with Herdr's WSL setting (Ubuntu), Claude Code 2.1.345 to 2.1.347,
Node 24.9. Native Linux takes the same path (`/proc`). Native Windows is covered by unit tests that
simulate it on Linux, and the PowerShell process query was run against a real Windows, but the whole
flow hasn't run there yet: reports welcome. macOS isn't supported yet (no `/proc`).

## Install

```sh
git clone https://github.com/RodrigoSosa96/herdr-mods.git
cd herdr-mods/remote-sessions
node bin/install.mjs
```

On Windows with Herdr's WSL setting, run it **inside WSL**, where Claude Code runs. It:

1. copies `mods/remote-sessions/` to Herdr's home (`~/.config/herdr-app/mods/`; from WSL, the one in your
   Windows profile), where it shows up as a panel;
2. writes the launcher `~/.local/bin/remote-sessions` (`remote-sessions.cmd` on Windows), pinned to the
   Node that ran the installer;
3. adds a `remote-sessions` entry to Herdr's `programs.json`, so the Watch tab gets the Claude icon.

Then check it: `remote-sessions doctor`. If you update Node with a version manager, run the installer again.

**From the Herdr gallery:** the mod alone can't do anything; it needs the CLI. After your agent adds the
mod, clone this repo and, in its `remote-sessions` folder, run `node bin/install.mjs --cli-only`.

**Uninstall:** `node bin/install.mjs --uninstall` (or `--cli-only --uninstall`). It removes the mod
folder, the launcher and its `programs.json` entry, and nothing else: delete the cloud list cache
(`~/.cache/remote-sessions/`, or `%LOCALAPPDATA%\remote-sessions\` on Windows) by hand if you want it gone.

### Put it in the sidebar

By default it opens as its own column on the left. To make it a section of the sidebar, under Agents,
clone the `main` layout (`ctrl-shift-l` to switch back) and add this block as the last child of
`sidebar-lists`:

```json
{ "id": "remote-sessions", "type": "block", "size": { "weight": 1 }, "min": 60,
  "content": { "mod": "remote-sessions", "props": { "docked": true } } }
```

## Configuration

Nothing is needed on a standard setup. If Claude Code keeps its files elsewhere, tell the CLI.
Each setting is taken from the first of:

1. an environment variable `REMOTE_SESSIONS_*`;
2. the config file;
3. `CLAUDE_CONFIG_DIR` (the Claude folder only, the same variable Claude Code uses);
4. the default.

Use the **config file** for anything the panel must see: Herdr starts the CLI without your shell's
profile, so variables exported in `.bashrc` or `.zshrc` don't reach it. Variables are for one-off runs
in a terminal.

| | Linux and WSL | Windows |
|---|---|---|
| Config file | `~/.config/remote-sessions/config.json` (`$XDG_CONFIG_HOME`) | `%APPDATA%\remote-sessions\config.json` |
| Claude folder | `~/.claude` | `%USERPROFILE%\.claude` |

`config.json`, every key optional:

```json
{
  "claudeDir": "/home/me/.claude",
  "language": "en",
  "useClaudeLogin": true
}
```

| Key | Variable | Meaning |
|---|---|---|
| `claudeDir` | `REMOTE_SESSIONS_CLAUDE_DIR` (or `CLAUDE_CONFIG_DIR`) | Claude Code's folder, with `sessions/` and `projects/` inside |
| `language` | `REMOTE_SESSIONS_LANG` | `en` or `es` |
| `useClaudeLogin` | `REMOTE_SESSIONS_USE_CLAUDE_LOGIN` | `true` (default): archive and list the cloud with Claude Code's login. `false`: local files only |
| | `REMOTE_SESSIONS_CONFIG` | Another config file |

A broken config file, or a key it doesn't know, is reported by `doctor` and ignored, never fatal.

## Language

English and Spanish. The panel follows, in order: the `lang` prop of its layout block, the CLI's
`--lang`, `REMOTE_SESSIONS_LANG`, `language` in the config file, and the system locale (`LC_ALL`,
`LC_MESSAGES`, `LANG`, then the OS). Herdr doesn't tell mods the system language, so in WSL, where the
locale is often `C.UTF-8`, set `"language": "es"` in the config file or the prop
(`"props": { "docked": true, "lang": "es" }`). All texts live in one `STRINGS` object per side
(`mods/remote-sessions/main.js`, `src/i18n.mjs`) for adding languages.

## Panel props

Set them in the layout block or with `tab.new {mod, props}`; all optional.

| Prop | Meaning |
|---|---|
| `docked` | `true`: drawn as a sidebar section, without its own background; a dot per session when the sidebar folds to a rail |
| `lang` | `"en"` or `"es"` |
| `cli` | Full path of the launcher, if it isn't in `~/.local/bin` |
| `machine` | A machine from `hc machine ls` whose sessions to show, instead of this computer |

## How Move works

A Remote Control session is a child process of the `claude remote-control` server, with no terminal of
its own. Resuming it with `claude --resume <id>` while it lives splits the conversation (two writers on
one file, each ignoring the other). Killing it isn't enough either: the server revives it on the next
message from the app and overwrites the local file with the cloud copy. Archiving it stops it on the
server for good and makes it read-only, so the terminal becomes the only writer.

**Move** archives the session through the sessions API, waits up to 20 seconds for its process to end,
and only then opens `claude --resume <id>` in the space for that folder (or a new space). If archiving
fails (no login, expired login, no network), nothing opens and the panel says why. With
`remoteControlAtStartup` on, the resumed terminal registers its own remote session, so you can keep going
from the app via the new entry. Archiving a session that is working stops its current turn.

With `"useClaudeLogin": false`, Move asks you to archive the session in the Claude app instead, waits up
to 10 minutes for its process to end, and then opens it. It can't tell archiving apart from the server
stopping: archive the session, don't just stop the server. Cancel stops waiting.

## Command line

```text
remote-sessions list [--json] [--fresh]  Remote Control sessions running on this computer, and the
                                       account's sessions in the cloud (--fresh: skip the cache)
remote-sessions watch <sessionId>      follow the conversation live, read-only (Ctrl+C to stop)
remote-sessions move <sessionId>       archive the session, wait until it stops, then say what to
                                       open (JSON); with useClaudeLogin off, wait until you archive it
remote-sessions archive <id>           archive a session from the list without opening it (JSON)
remote-sessions doctor                 where it looks for things, and what it found
Options: --lang en|es
```

## Development

```sh
npm test                # node --test, no dependencies
npm run typecheck       # JSDoc types of the CLI (fetches TypeScript into node_modules, not saved)
npm run typecheck:mod   # the mod, against the gpui-kit.d.ts Herdr generates (needs Herdr installed)
herdr-app check mods/remote-sessions
```

No build step: what runs is the source. Types are JSDoc checked with `checkJs`. See
[AGENTS.md](AGENTS.md) for the rules and [docs/design.md](docs/design.md) for the verified facts the
design rests on.

## License

[MIT](../LICENSE) © 2026 Rodrigo Sosa
