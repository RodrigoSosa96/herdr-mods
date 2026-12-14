#!/usr/bin/env node
// Installs the remote-sessions mod into Herdr desktop and puts the CLI on ~/.local/bin.
//   node bin/install.mjs               install (or update)
//   node bin/install.mjs --uninstall   remove both
//   node bin/install.mjs --cli-only    only the CLI (the mod was added from the gallery)
// HERDR_APP_HOME picks another Herdr home folder.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { install } from "../src/install.mjs";

const args = process.argv.slice(2);
const unknown = args.filter((a) => !["--uninstall", "--cli-only"].includes(a));
if (unknown.length > 0) {
  console.error(`Unknown option: ${unknown.join(" ")}\nUsage: node bin/install.mjs [--uninstall] [--cli-only]`);
  process.exit(2);
}
try {
  await install({
    uninstall: args.includes("--uninstall"),
    withMod: !args.includes("--cli-only"),
    repo: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  });
} catch (e) {
  console.error(`Install failed: ${/** @type {Error} */ (e).message}`);
  process.exit(1);
}
