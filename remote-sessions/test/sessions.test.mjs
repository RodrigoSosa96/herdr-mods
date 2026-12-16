import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRemoteSessions, localBridgeIds, localEnvironments } from "../src/sessions.mjs";
import { procfs, windowsProcesses } from "../src/procs.mjs";

async function world() {
  const root = await mkdtemp(join(tmpdir(), "rs-sessions-"));
  const sessionsDir = join(root, "sessions");
  const procRoot = join(root, "proc");
  const projectsDir = join(root, "projects");
  await mkdir(sessionsDir);
  await mkdir(procRoot);
  await mkdir(projectsDir);
  return {
    sessionsDir,
    procRoot,
    projectsDir,
    processes: async () => procfs(procRoot),
    async proc(pid, ppid, argv, start = null) {
      await mkdir(join(procRoot, String(pid)), { recursive: true });
      // comm may hold spaces and parentheses: the case that breaks a naive split. With a start time,
      // the full line, where it is field 22.
      const tail = start === null ? "1 1 0" : `1 1 0 -1 4194304 0 0 0 0 1 2 0 0 20 0 12 0 ${start} 1000`;
      await writeFile(join(procRoot, String(pid), "stat"), `${pid} (cl aude) x) S ${ppid} ${tail}`);
      await writeFile(join(procRoot, String(pid), "cmdline"), argv.join("\0") + "\0");
    },
    async pointer(folder, content) {
      await mkdir(join(projectsDir, folder), { recursive: true });
      const body = typeof content === "string" ? content : JSON.stringify({
        sessionId: "session_ready", source: "standalone", dir: "/w/demo", machineId: "machine-demo", ...content,
      });
      await writeFile(join(projectsDir, folder, "bridge-pointer.json"), body);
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

test("localEnvironments: the environments of remote-control servers alive here, started when their pointer says", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER, 5000);
  await w.pointer("-w-demo", { environmentId: "env_demo", pid: 10, procStart: "5000" });
  await w.proc(20, 1, SERVER, 6000);
  await w.pointer("-w-reused", { environmentId: "env_reused", pid: 20, procStart: "1234" }); // pid reused by a newer server
  await w.pointer("-w-gone", { environmentId: "env_gone", pid: 30, procStart: "7000" }); // no /proc/30: dead
  await w.proc(40, 1, ["zsh"], 8000);
  await w.pointer("-w-zsh", { environmentId: "env_zsh", pid: 40, procStart: "8000" }); // pid reused by another program
  await w.proc(50, 1, SERVER, 9000);
  await w.pointer("-w-nostart", { environmentId: "env_nostart", pid: 50 }); // no procStart: liveness alone
  assert.deepEqual((await localEnvironments(w)).sort(), ["env_demo", "env_nostart"]);
});

test("localEnvironments tolerates broken pointers, missing fields and a missing folder", async () => {
  const w = await world();
  await w.proc(10, 1, SERVER, 5000);
  await w.pointer("-w-demo", { environmentId: "env_demo", pid: 10, procStart: 5000 }); // a number also counts
  await w.pointer("-w-broken", '{"environmentId":"env_x","pid":1');
  await w.pointer("-w-noenv", { environmentId: "", pid: 10 });
  await w.pointer("-w-nopid", { environmentId: "env_nopid" });
  await w.pointer("-w-badpid", { environmentId: "env_badpid", pid: "10" });
  await w.pointer("-w-null", "null");
  await mkdir(join(w.projectsDir, "-w-empty"));
  await writeFile(join(w.projectsDir, "stray-file"), "x");
  assert.deepEqual(await localEnvironments(w), ["env_demo"]);
  assert.deepEqual(await localEnvironments({ ...w, projectsDir: "/does/not/exist" }), []);
});

test("localEnvironments on Windows, where the start time is unknown: a live remote-control pid is enough", async () => {
  const w = await world();
  await w.pointer("-w-demo", { environmentId: "env_demo", pid: 10, procStart: "5000" });
  await w.pointer("-w-other", { environmentId: "env_other", pid: 20, procStart: "6000" });
  const run = async () => JSON.stringify([
    { ProcessId: 10, ParentProcessId: 1, CommandLine: "claude.exe remote-control --name demo" },
    { ProcessId: 20, ParentProcessId: 1, CommandLine: "notepad.exe" },
  ]);
  const processes = (pids) => windowsProcesses(pids, { run, kill: () => true });
  assert.deepEqual(await localEnvironments({ projectsDir: w.projectsDir, processes }), ["env_demo"]);
});
