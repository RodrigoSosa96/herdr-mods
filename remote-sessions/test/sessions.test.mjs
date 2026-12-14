import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRemoteSessions, localBridgeIds } from "../src/sessions.mjs";
import { procfs, windowsProcesses } from "../src/procs.mjs";

async function world() {
  const root = await mkdtemp(join(tmpdir(), "rs-sessions-"));
  const sessionsDir = join(root, "sessions");
  const procRoot = join(root, "proc");
  await mkdir(sessionsDir);
  await mkdir(procRoot);
  return {
    sessionsDir,
    procRoot,
    processes: async () => procfs(procRoot),
    async proc(pid, ppid, argv) {
      await mkdir(join(procRoot, String(pid)), { recursive: true });
      // comm may hold spaces and parentheses: the case that breaks a naive split
      await writeFile(join(procRoot, String(pid), "stat"), `${pid} (cl aude) x) S ${ppid} 1 1 0`);
      await writeFile(join(procRoot, String(pid), "cmdline"), argv.join("\0") + "\0");
    },
    async session(pid, extra = {}) {
      await writeFile(
        join(sessionsDir, `${pid}.json`),
        JSON.stringify({
          pid,
          sessionId: `sid-${pid}`,
          bridgeSessionId: `session_${pid}`,
          cwd: "/home/u/projects",
          name: `projects-${pid}`,
          status: "idle",
          updatedAt: 1000 + pid,
          entrypoint: "sdk-cli",
          ...extra,
        }),
      );
    },
  };
}

const SERVER = ["claude", "remote-control", "--name", "projects"];

test("lists an sdk-cli session that is a child of claude remote-control", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER);
  await w.proc(11, 10, ["/x/claude", "--print", "--sdk-url", "https://x"]);
  await w.session(11);
  assert.deepEqual(await listRemoteSessions(w), [
    {
      sessionId: "sid-11",
      bridgeSessionId: "session_11",
      pid: 11,
      cwd: "/home/u/projects",
      name: "projects-11",
      status: "idle",
      updatedAt: 1011,
      server: "projects",
    },
  ]);
});

test("skips interactive sessions, dead pids and parents that aren't remote-control", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER);
  await w.proc(11, 10, ["claude"]);
  await w.session(11, { entrypoint: "cli" });
  await w.session(12); // no /proc/12: dead
  await w.proc(20, 1, ["zsh"]);
  await w.proc(21, 20, ["claude", "--print"]); // pid reused by another program
  await w.session(21);
  assert.deepEqual(await listRemoteSessions(w), []);
});

test("a truncated JSON is skipped without throwing and the rest is listed", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER);
  await w.proc(11, 10, ["claude", "--print"]);
  await w.session(11);
  await writeFile(join(w.sessionsDir, "99.json"), '{"pid":99,"sessionId":"x');
  await writeFile(join(w.sessionsDir, "11.abc.key"), "not json");
  const out = await listRemoteSessions(w);
  assert.deepEqual(out.map((s) => s.pid), [11]);
});

test("two sessions in the same folder, the most recent first", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER);
  await w.proc(11, 10, ["claude", "--print"]);
  await w.proc(12, 10, ["claude", "--print"]);
  await w.session(11, { status: "busy" });
  await w.session(12);
  const out = await listRemoteSessions(w);
  assert.deepEqual(out.map((s) => [s.pid, s.status]), [[12, "idle"], [11, "busy"]]);
});

test("missing fields give neutral values; a server without --name gives null", async () => {
  const w = await world();
  await w.proc(10, 1, ["claude", "remote-control"]);
  await w.proc(11, 10, ["claude", "--print"]);
  await writeFile(join(w.sessionsDir, "11.json"), JSON.stringify({ pid: 11, sessionId: "s", entrypoint: "sdk-cli" }));
  assert.deepEqual(await listRemoteSessions(w), [
    { sessionId: "s", bridgeSessionId: null, pid: 11, cwd: null, name: null, status: "unknown", updatedAt: null, server: null },
  ]);
});

test("a missing sessionsDir gives an empty list", async () => {
  assert.deepEqual(await listRemoteSessions({ sessionsDir: "/does/not/exist", processes: async () => procfs("/proc") }), []);
});

test("on Windows the parent comes from one PowerShell query, and quoting is understood", async () => {
  const w = await world();
  await w.session(11);
  const run = async () => JSON.stringify([
    { ProcessId: 11, ParentProcessId: 10, CommandLine: "claude.exe --print" },
    { ProcessId: 10, ParentProcessId: 1, CommandLine: '"C:\\Program Files\\claude.exe" remote-control --name "My Project"' },
  ]);
  const processes = (pids) => windowsProcesses(pids, { run, kill: () => true });
  const [s] = await listRemoteSessions({ sessionsDir: w.sessionsDir, processes });
  assert.deepEqual([s.sessionId, s.server], ["sid-11", "My Project"]);
});

test("localBridgeIds: the remote ids of every session with a live process here, remote-control or not", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER);
  await w.proc(11, 10, ["claude"]);
  await w.proc(12, 1, ["claude"]);
  await w.session(11);
  await w.session(12, { entrypoint: "cli" });
  await w.session(13); // its process is gone
  await w.session(14, { bridgeSessionId: null });
  await w.proc(14, 1, ["claude"]);
  assert.deepEqual((await localBridgeIds(w)).sort(), ["session_11", "session_12"]);
  assert.deepEqual(await localBridgeIds({ ...w, sessionsDir: join(w.sessionsDir, "missing") }), []);
});
