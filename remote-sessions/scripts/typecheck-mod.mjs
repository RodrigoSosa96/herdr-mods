#!/usr/bin/env node
// Type-checks the mod against the API types Herdr generates. Herdr writes gpui-kit.d.ts into each
// installed mod folder (it isn't published separately), so this copies it from there first.
// Needs Herdr desktop installed and the mod opened once. HERDR_APP_HOME picks another home folder.
import { copyFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectWsl } from "../src/config.mjs";
import { findHerdrHome, MOD } from "../src/install.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const herdrHome = await findHerdrHome({ env: process.env, platform: process.platform, wsl: process.platform === "linux" && detectWsl(), home: homedir() });
const mods = join(herdrHome, "mods");
const folders = [MOD, ...(await readdir(mods).catch(() => []))];
const source = folders.map((f) => join(mods, f, "gpui-kit.d.ts")).find((p) => existsSync(p));
if (!source) {
  console.error(`No gpui-kit.d.ts under ${mods}. Install the mod and open Herdr once, then run this again.`);
  process.exit(1);
}
await copyFile(source, join(repo, "mods", MOD, "gpui-kit.d.ts"));
execFileSync("npx", ["tsc", "-p", join(repo, "mods", MOD, "jsconfig.json")], { stdio: "inherit", shell: process.platform === "win32" });
console.log("mod: no type errors");
