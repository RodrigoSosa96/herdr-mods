import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { procfs, splitCommandLine, parseCim, windowsProcesses } from "../src/procs.mjs";

test("procfs reads the parent after the last ')' and argv split on NUL", async () => {
  const root = await mkdtemp(join(tmpdir(), "rs-proc-"));
  await mkdir(join(root, "11"));
  await writeFile(join(root, "11", "stat"), "11 (cl aude) x) S 10 1 1 0");
  await writeFile(join(root, "11", "cmdline"), "claude\0--print\0");
  const p = procfs(root);
  assert.equal(await p.parentOf(11), 10);
  assert.deepEqual(await p.argvOf(11), ["claude", "--print"]);
  assert.equal(await p.isAlive(11), true);
  assert.equal(await p.isAlive(12), false);
  assert.equal(await p.parentOf(12), null);
  assert.equal(await p.argvOf(12), null);
});

test("procfs startOf is field 22 of stat (start time in ticks), as Claude Code writes procStart", async () => {
  const root = await mkdtemp(join(tmpdir(), "rs-proc-"));
  await mkdir(join(root, "11"));
  await writeFile(join(root, "11", "stat"),
    "11 (cl aude) x) S 10 11 11 0 -1 4194560 2000 0 0 0 30 5 0 0 20 0 11 0 5000123 1000000 5000 18446744073709551615\n");
  await mkdir(join(root, "12"));
  await writeFile(join(root, "12", "stat"), "12 (short) S 10 1 1 0");
  const p = procfs(root);
  assert.equal(await p.startOf(11), "5000123");
  assert.equal(await p.startOf(12), null);
  assert.equal(await p.startOf(13), null);
  assert.equal(await windowsProcesses([], { run: async () => "[]" }).then((w) => w.startOf(11)), null);
});

test("splitCommandLine follows Windows quoting", () => {
  assert.deepEqual(splitCommandLine('"C:\\Program Files\\claude.exe" remote-control --name "My Project"'),
    ["C:\\Program Files\\claude.exe", "remote-control", "--name", "My Project"]);
  assert.deepEqual(splitCommandLine("claude.exe  --print"), ["claude.exe", "--print"]);
  assert.deepEqual(splitCommandLine(""), []);
});

test("parseCim accepts a list, a single object and nothing", () => {
  const many = parseCim('[{"ProcessId":10,"ParentProcessId":1,"CommandLine":"claude remote-control"},{"ProcessId":11,"ParentProcessId":10,"CommandLine":null}]');
  assert.deepEqual([...many.entries()], [[10, { ppid: 1, commandLine: "claude remote-control" }], [11, { ppid: 10, commandLine: null }]]);
  assert.deepEqual([...parseCim('{"ProcessId":5,"ParentProcessId":4,"CommandLine":"x"}').keys()], [5]);
  assert.equal(parseCim("").size, 0);
  assert.equal(parseCim("not json").size, 0);
  assert.equal(parseCim('[{"ProcessId":"5"}]').size, 0);
});

test("windowsProcesses asks PowerShell once, only for the given pids and their parents", async () => {
  const scripts = [];
  const run = async (script) => {
    scripts.push(script);
    return '[{"ProcessId":11,"ParentProcessId":10,"CommandLine":"claude --print"},{"ProcessId":10,"ParentProcessId":1,"CommandLine":"\\"C:\\\\x\\\\claude.exe\\" remote-control --name demo"}]';
  };
  const p = await windowsProcesses([11, 11.5, -3], { run, kill: () => true });
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], /\$ids = @\(11\)/);
  assert.doesNotMatch(scripts[0], /11\.5|-3/);
  assert.equal(await p.parentOf(11), 10);
  assert.deepEqual(await p.argvOf(10), ["C:\\x\\claude.exe", "remote-control", "--name", "demo"]);
  assert.equal(await p.argvOf(99), null);
});

test("windowsProcesses: no pids means no PowerShell; a failing PowerShell means no processes", async () => {
  let calls = 0;
  const none = await windowsProcesses([], { run: async () => { calls++; return "[]"; } });
  assert.equal(calls, 0);
  assert.equal(await none.parentOf(1), null);
  const broken = await windowsProcesses([11], { run: async () => { throw new Error("no powershell"); } });
  assert.equal(await broken.parentOf(11), null);
});

test("on Windows a process is alive when signal 0 reaches it (EPERM counts)", async () => {
  const p = await windowsProcesses([], {
    run: async () => "[]",
    kill: (pid) => {
      if (pid === 1) return true;
      throw Object.assign(new Error("x"), { code: pid === 2 ? "EPERM" : "ESRCH" });
    },
  });
  assert.equal(await p.isAlive(1), true);
  assert.equal(await p.isAlive(2), true);
  assert.equal(await p.isAlive(3), false);
});
