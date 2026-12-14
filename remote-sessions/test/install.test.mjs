import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, stat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launcherScript, launcherPath, findHerdrHome, updatePrograms, install } from "../src/install.mjs";

test("the launcher pins node's absolute path, on each platform", () => {
  assert.equal(launcherScript({ platform: "linux", node: "/opt/node/bin/node", repo: "/src/rs" }),
    '#!/bin/sh\nexec "/opt/node/bin/node" "/src/rs/bin/remote-sessions" "$@"\n');
  assert.equal(launcherScript({ platform: "win32", node: "C:\\node\\node.exe", repo: "C:\\src\\rs" }),
    '@echo off\r\n"C:\\node\\node.exe" "C:\\src\\rs\\bin\\remote-sessions" %*\r\n');
  assert.equal(launcherPath({ platform: "linux", home: "/home/u" }), "/home/u/.local/bin/remote-sessions");
  assert.equal(launcherPath({ platform: "win32", home: "C:\\Users\\u" }), "C:\\Users\\u\\.local\\bin\\remote-sessions.cmd");
});

test("Herdr's home: HERDR_APP_HOME, the Windows profile from WSL, or ~/.config/herdr-app", async () => {
  assert.equal(await findHerdrHome({ env: { HERDR_APP_HOME: "/x" }, platform: "linux", wsl: true, home: "/home/u" }), "/x");
  const calls = [];
  const exec = async (file, args) => {
    calls.push(file);
    return file === "cmd.exe" ? "C:\\Users\\Someone\r\n" : "/mnt/c/Users/Someone\n";
  };
  assert.equal(await findHerdrHome({ env: {}, platform: "linux", wsl: true, home: "/home/u", exec }), "/mnt/c/Users/Someone/.config/herdr-app");
  assert.deepEqual(calls, ["cmd.exe", "wslpath"]);
  assert.equal(await findHerdrHome({ env: {}, platform: "linux", wsl: false, home: "/home/u" }), "/home/u/.config/herdr-app");
  assert.equal(await findHerdrHome({ env: {}, platform: "win32", wsl: false, home: "C:\\Users\\u" }), "C:\\Users\\u\\.config\\herdr-app");
  await assert.rejects(findHerdrHome({ env: {}, platform: "linux", wsl: true, home: "/home/u", exec: async () => "%USERPROFILE%" }), /HERDR_APP_HOME/);
});

test("updatePrograms touches only its own key and leaves unreadable files alone", () => {
  const added = JSON.parse(updatePrograms('{"programs":{"x":{"name":"X"}},"shells":["xonsh"]}', "add"));
  assert.deepEqual(Object.keys(added.programs), ["x", "remote-sessions"]);
  assert.deepEqual(added.shells, ["xonsh"]);
  assert.deepEqual(JSON.parse(updatePrograms(JSON.stringify(added), "remove")), { programs: { x: { name: "X" } }, shells: ["xonsh"] });
  assert.equal(updatePrograms(updatePrograms("", "add"), "remove"), "");
  assert.equal(updatePrograms("{ broken", "add"), null);
  assert.equal(updatePrograms("[]", "add"), null);
});

test("install copies the mod, writes the launcher and programs.json; uninstall undoes all three", async () => {
  const root = await mkdtemp(join(tmpdir(), "rs-install-"));
  const repo = join(root, "repo");
  await mkdir(join(repo, "mods", "remote-sessions"), { recursive: true });
  await writeFile(join(repo, "mods", "remote-sessions", "main.js"), "// mod");
  await writeFile(join(repo, "mods", "remote-sessions", "mod.json"), "{}");
  await writeFile(join(repo, "mods", "remote-sessions", "gpui-kit.d.ts"), "// generated");
  const herdr = join(root, "herdr");
  await mkdir(join(herdr, "mods"), { recursive: true });
  const home = join(root, "home");
  const opts = { env: { HERDR_APP_HOME: herdr }, platform: "linux", home, repo, node: "/n/node", log: () => {} };

  await install(opts);
  assert.deepEqual((await readdir(join(herdr, "mods", "remote-sessions"))).sort(), ["main.js", "mod.json"]);
  const launcher = join(home, ".local", "bin", "remote-sessions");
  assert.match(await readFile(launcher, "utf8"), /exec "\/n\/node"/);
  assert.equal((await stat(launcher)).mode & 0o111, 0o111);
  assert.ok(JSON.parse(await readFile(join(herdr, "programs.json"), "utf8")).programs["remote-sessions"]);

  await install({ ...opts, uninstall: true });
  await assert.rejects(stat(join(herdr, "mods", "remote-sessions")));
  await assert.rejects(stat(launcher));
  await assert.rejects(stat(join(herdr, "programs.json")));
});

test("--cli-only leaves Herdr's folder untouched, installing and uninstalling", async () => {
  const root = await mkdtemp(join(tmpdir(), "rs-install-"));
  const herdr = join(root, "herdr");
  await mkdir(herdr);
  const opts = { env: { HERDR_APP_HOME: herdr }, platform: "linux", home: join(root, "home"), repo: join(root, "repo"), node: "/n/node", log: () => {}, withMod: false };
  await install(opts);
  assert.deepEqual(await readdir(herdr), []);
  assert.ok(await stat(join(root, "home", ".local", "bin", "remote-sessions")));
  // A gallery install keeps its programs.json entry when only the CLI goes.
  const programs = '{"programs":{"remote-sessions":{"name":"Remote session"}}}';
  await writeFile(join(herdr, "programs.json"), programs);
  await install({ ...opts, uninstall: true });
  assert.equal(await readFile(join(herdr, "programs.json"), "utf8"), programs);
  await assert.rejects(stat(join(root, "home", ".local", "bin", "remote-sessions")));
});
