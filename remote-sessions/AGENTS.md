# AGENTS.md

## What this is

A Herdr desktop panel for Claude Code's Remote Control sessions: lists them, watches one live, and moves
one into a Herdr tab after archiving it with Claude Code's saved login (or, with `useClaudeLogin` off,
once the person has archived it in the Claude app). It also lists the account's cloud sessions. The facts the design rests on
are in `docs/design.md`; the user-facing story, configuration and warnings in `README.md`; the gallery
recipe in `RECIPE.md`. It is one mod of the `herdr-mods` collection: the root `AGENTS.md` has the
rules every mod shares.

## Layout

- `src/`: all the logic, Node ESM with no dependencies. Anything that touches disk, `/proc`, the network
  or other programs gets it as a parameter (paths, `fetch`, `processes`, `spawn`), so tests use fixtures.
  - `config.mjs`: where everything is, per platform, and the precedence of env, config file and defaults.
  - `procs.mjs`: parent processes and liveness (`/proc`, or PowerShell on Windows).
  - `i18n.mjs`: every user-facing text, `en` and `es`, with the same keys and placeholders.
  - `activity.mjs`: reads transcripts (events for Watch, the generated title).
  - `api.mjs`: the only module that reads Claude Code's login and goes to the network (sessions API).
  - `cloud.mjs`: the cloud list, its cache and the claude.ai address of a session.
- `bin/remote-sessions`: the CLI the mod calls. `bin/install.mjs`: installer.
- `mods/remote-sessions/`: the Herdr mod (`main.js`, `mod.json`). View only; logic goes in `src/`.
  Its texts are in its own `STRINGS` (a mod can't import from `src/`).
- `test/`: `node --test`.

## Commands

From this folder (`remote-sessions/`); the repo root has no `package.json`.

```sh
npm test                # all tests
npm run typecheck       # JSDoc + checkJs for src/, bin/ and scripts/
npm run typecheck:mod   # the mod, against the gpui-kit.d.ts Herdr generates
node bin/install.mjs    # copy the mod into Herdr and refresh the launcher
```

## Rules

- No npm dependencies: Node 24 and nothing else. No build step.
- Claude Code's registry (`sessions/*.json`), bridge pointers (`projects/*/bridge-pointer.json`) and
  transcripts are internal formats: every read must tolerate missing files, broken JSON and missing
  fields by returning fewer rows, never by throwing.
- Never resume a remote session while its process lives: it splits the conversation. Move archives it
  (or waits for the person to) and opens it only once its process has ended.
- The Claude login is read only in `src/api.mjs`, only while `useClaudeLogin` is on, and only sent to
  `api.anthropic.com`. Never print, log, cache or write it, never use the refresh token, and check ids
  before building URLs. Everything else (the rest of `src/`, `bin/`, the mod) stays local: no tokens,
  no network. `test/offline.test.mjs` enforces the boundary. Tests use doubles for `fetch` and fake
  tokens that don't look real; never the real home, cache or network.
- New texts go in both languages (`test/i18n.test.mjs` checks parity), in the CLI and in the mod.
- Edit the mod here and copy it with `node bin/install.mjs`, never the other way round. Herdr's guide to
  writing mods is the `AGENTS.md` in Herdr's home folder.
- Tests and docs use neutral names (`/w/demo`, `Release checklist`): no real projects or paths.
