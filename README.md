# Herdr mods

Mods for [Herdr desktop](https://herdr.dev). Each folder is one mod, laid out like Herdr's home folder
(`mods/<name>/`) with a `RECIPE.md` that describes it and a `preview.png`, so each one is its own entry
in Herdr's gallery.

| Folder | What it is |
| --- | --- |
| [remote-sessions](remote-sessions/) | A panel for the Claude Code sessions you started away from your desk with Remote Control. **Move archives the remote session and resumes it here in one click.** Also: title and status, watch one live, and the account's sessions in the cloud. Needs its small Node CLI, and archives with Claude Code's saved login; Anthropic's terms say developers "may not collect, store, or intermediate Claude.ai credentials or session tokens" ([source](https://code.claude.com/docs/en/legal-and-compliance.md#authentication-and-credential-use), [the risk](remote-sessions/README.md#the-claude-login-read-this-first); it can be turned off). |

> Unofficial. Not made, endorsed or supported by Anthropic or by Herdr.

## Install one

Each folder's `README.md` has the details. In short:

### remote-sessions

It needs a CLI next to the mod, so install it from a clone, on the machine where Claude Code runs (inside
WSL with Herdr's WSL setting):

```sh
git clone https://github.com/RodrigoSosa96/herdr-mods.git
cd herdr-mods/remote-sessions
node bin/install.mjs
remote-sessions doctor
```

If your Herdr agent already added the mod from the gallery, run `node bin/install.mjs --cli-only`
instead. Uninstall with `node bin/install.mjs --uninstall`. Requirements, configuration and how Move
works are in [remote-sessions/README.md](remote-sessions/README.md).

### Any mod, from the gallery or by hand

Ask your Herdr agent, with the folder's link:

> Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/RodrigoSosa96/herdr-mods/tree/main/remote-sessions

By hand: copy the folder's `mods/<name>/` into `~/.config/herdr-app/mods/`, run
`herdr-app check ~/.config/herdr-app/mods/<name>`, and place it as its `RECIPE.md` says. A mod that
needs a CLI, like remote-sessions, also needs its installer run as shown above.

## Development

Each mod is self-contained: run its commands from its folder (`cd remote-sessions && npm test`). See
[AGENTS.md](AGENTS.md) for the layout and the rules every mod follows.

## License

[MIT](LICENSE) © 2026 Rodrigo Sosa
