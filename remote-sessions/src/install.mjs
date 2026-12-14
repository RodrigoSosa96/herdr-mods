import { execFile } from "node:child_process";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { detectWsl } from "./config.mjs";

export const MOD = "remote-sessions";

/**
 * @typedef {{
 *   platform: string,
 *   wsl: boolean,
 *   home: string,
 *   node: string,
 *   repo: string,
 *   herdrHome: string,
 *   launcher: string,
 * }} Plan
 */

/**
 * The script that puts the CLI on the PATH. It pins the absolute path of node, because Herdr runs
 * programs without the interactive shell's PATH (version managers like fnm or nvm aren't loaded).
 * @param {{ platform: string, node: string, repo: string }} where
 */
export function launcherScript({ platform, node, repo }) {
  if (platform === "win32") return `@echo off\r\n"${node}" "${path.win32.join(repo, "bin", MOD)}" %*\r\n`;
  return `#!/bin/sh\nexec "${node}" "${path.posix.join(repo, "bin", MOD)}" "$@"\n`;
}

/**
 * Where the launcher goes: ~/.local/bin, which the mod calls by its full path.
 * @param {{ platform: string, home: string }} where
 */
export function launcherPath({ platform, home }) {
  return platform === "win32" ? path.win32.join(home, ".local", "bin", `${MOD}.cmd`) : path.posix.join(home, ".local", "bin", MOD);
}

/**
 * @param {string} file
 * @param {string[]} args
 * @returns {Promise<string>}
 */
const run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 10_000, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

/**
 * Herdr desktop's home folder. Inside WSL, Herdr runs on Windows: its home is in the Windows profile.
 * @param {{ env: Record<string, string | undefined>, platform: string, wsl: boolean, home: string, exec?: typeof run }} where
 */
export async function findHerdrHome({ env, platform, wsl, home, exec = run }) {
  if (env.HERDR_APP_HOME) return env.HERDR_APP_HOME;
  if (wsl) {
    const profile = (await exec("cmd.exe", ["/d", "/c", "echo %USERPROFILE%"])).trim();
    if (!/^[A-Za-z]:\\/.test(profile)) throw new Error(`couldn't read the Windows profile folder (got "${profile}"); set HERDR_APP_HOME`);
    const linux = (await exec("wslpath", ["-u", profile])).trim();
    return path.posix.join(linux, ".config", "herdr-app");
  }
  return (platform === "win32" ? path.win32 : path.posix).join(home, ".config", "herdr-app");
}

/**
 * Adds or removes the `remote-sessions` entry in Herdr's programs.json, so the "Watch" tab shows the
 * Claude icon. Touches only that key; a file it can't read is left alone.
 * @param {string} text current file contents, or "" when there is none
 * @param {"add" | "remove"} action
 * @returns {string | null} the new contents, "" to delete the file, or null to leave it as it is
 */
export function updatePrograms(text, action) {
  /** @type {any} */
  let data = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  }
  data.programs ??= {};
  if (action === "add") data.programs[MOD] = { name: "Remote session", icon: "icons/claude.svg", tint: false };
  else delete data.programs[MOD];
  if (Object.keys(data.programs).length === 0) delete data.programs;
  return Object.keys(data).length === 0 ? "" : JSON.stringify(data, null, 2) + "\n";
}

/**
 * Installs (or removes) the mod and the launcher. Idempotent. Never touches Claude Code's settings
 * or Herdr's shipped mods.
 * @param {{
 *   uninstall?: boolean,
 *   withMod?: boolean,
 *   env?: Record<string, string | undefined>,
 *   platform?: string,
 *   home?: string,
 *   repo: string,
 *   node?: string,
 *   log?: (line: string) => void,
 *   exec?: typeof run,
 * }} options
 */
export async function install({ uninstall = false, withMod = true, env = process.env, platform = process.platform, home = homedir(), repo, node = process.execPath, log = console.log, exec = run }) {
  const wsl = platform === "linux" && detectWsl(env);
  const herdrHome = await findHerdrHome({ env, platform, wsl, home, exec });
  const p = wsl || platform !== "win32" ? path.posix : path.win32;
  const modDir = p.join(herdrHome, "mods", MOD);
  const launcher = launcherPath({ platform, home });
  const programs = p.join(herdrHome, "programs.json");
  const current = await readFile(programs, "utf8").catch(() => "");

  if (uninstall) {
    await rm(launcher, { force: true });
    if (withMod) {
      await rm(modDir, { recursive: true, force: true });
      const next = updatePrograms(current, "remove");
      if (next === "") await rm(programs, { force: true });
      else if (next !== null && next !== current) await writeFile(programs, next);
    }
    log(`Removed ${withMod ? `${modDir} and ` : ""}${launcher}`);
    return;
  }

  await mkdir(path.dirname(launcher), { recursive: true });
  await writeFile(launcher, launcherScript({ platform, node, repo }));
  if (platform !== "win32") await chmod(launcher, 0o755);
  if (withMod) {
    await mkdir(p.join(herdrHome, "mods"), { recursive: true }).catch(() => {});
    // A copy, not a link: Windows doesn't reliably follow WSL symlinks.
    await rm(modDir, { recursive: true, force: true });
    await cp(path.join(repo, "mods", MOD), modDir, { recursive: true, filter: (src) => !/gpui-kit\.d\.ts$/.test(src) });
    const next = updatePrograms(current, "add");
    if (next !== null && next !== current) await writeFile(programs, next);
  }
  log(`Installed ${withMod ? `${modDir} and ` : ""}${launcher}`);
  log(`Check the setup with: ${platform === "win32" ? `${MOD}.cmd` : MOD} doctor`);
}
