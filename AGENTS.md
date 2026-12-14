# AGENTS.md

## What this is

A collection of Herdr desktop mods. Each top-level folder is one mod and one entry in Herdr's gallery:
its `RECIPE.md`, its `preview.png` and its `mods/<name>/` sit side by side, laid out like Herdr's home
folder. Anything else a mod needs (a CLI, tests, docs, its `package.json`) lives in the same folder, so
each one stands alone.

| Folder | Rules |
|---|---|
| `remote-sessions/` | [`remote-sessions/AGENTS.md`](remote-sessions/AGENTS.md) |

## Working on a mod

- Run its commands from its folder (`cd remote-sessions && npm test`). There is no root `package.json`.
- Read the mod's own `AGENTS.md` first: its rules win over this file.
- CI runs `npm test` and `npm run typecheck` in every folder listed in `.github/workflows/ci.yml`. Add a
  new mod there.

## Adding a mod

- A new folder with `RECIPE.md`, `preview.png` (16:10, the gallery card) and `mods/<name>/`. No
  `layouts/` folder.
- A row in the root `README.md` table and in the table above.

## Rules for every mod

- No npm dependencies: Node 24 and nothing else. No build step.
- Edit the mod here and copy it into Herdr with its installer, never the other way round. Herdr's guide
  to writing mods is the `AGENTS.md` in Herdr's home folder.
- Tests and docs use neutral names (`/w/demo`, `Release checklist`): no real projects or paths.
