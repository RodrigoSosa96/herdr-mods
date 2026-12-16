import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.mjs";

function io() {
  const out = [];
  const err = [];
  return { out, err, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } };
}

/** A Claude folder with one Remote Control session (pid 11, child of server 10) and its transcript. */
async function fixtureEnv(extra = {}) {
  const root = await mkdtemp(join(tmpdir(), "rs-cli-"));
  const claudeDir = join(root, "claude");
  const procRoot = join(root, "proc");
  await mkdir(join(procRoot, "10"), { recursive: true });
  await mkdir(join(procRoot, "11"), { recursive: true });
  await mkdir(join(claudeDir, "sessions"), { recursive: true });
  await writeFile(join(procRoot, "10", "stat"), "10 (claude) S 1 1");
  await writeFile(join(procRoot, "10", "cmdline"), "claude\0remote-control\0--name\0demo\0");
  await writeFile(join(procRoot, "11", "stat"), "11 (claude) S 10 1");
  await writeFile(join(procRoot, "11", "cmdline"), "claude\0--print\0");
  await writeFile(
    join(claudeDir, "sessions", "11.json"),
    JSON.stringify({ pid: 11, sessionId: "sid", bridgeSessionId: "session_x", entrypoint: "sdk-cli", cwd: "/w/demo", name: "demo-93", status: "busy", updatedAt: 5 }),
  );
  await mkdir(join(claudeDir, "projects", "-w-demo"), { recursive: true });
  await writeFile(
    join(claudeDir, "projects", "-w-demo", "sid.jsonl"),
    [
      { type: "user", message: { content: "run the tests" } },
      { type: "ai-title", aiTitle: "Release checklist", sessionId: "sid" },
      { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }] } },
    ].map((l) => JSON.stringify(l) + "\n").join(""),
  );
  return {
    REMOTE_SESSIONS_CLAUDE_DIR: claudeDir,
    REMOTE_SESSIONS_PROC_ROOT: procRoot,
    REMOTE_SESSIONS_CONFIG: join(root, "no-config.json"),
    REMOTE_SESSIONS_LANG: "en",
    // Never the real cache, and the Claude login off unless a test turns it on (with doubles).
    XDG_CACHE_HOME: join(root, "cache"),
    REMOTE_SESSIONS_USE_CLAUDE_LOGIN: "0",
    ...extra,
  };
}

test("list --json prints the sessions with their local title and the language, and returns 0", async () => {
  const t = io();
  assert.equal(await main(["list", "--json"], { env: await fixtureEnv(), ...t }), 0);
  assert.deepEqual(JSON.parse(t.out.join("")), {
    lang: "en",
    archive: "manual",
    sessions: [
      { sessionId: "sid", bridgeSessionId: "session_x", pid: 11, cwd: "/w/demo", name: "demo-93", status: "busy", updatedAt: 5, server: "demo", title: "Release checklist", used: true },
    ],
    cloud: [],
    cloudError: null,
  });
});

test("list without --json prints a readable table, in the chosen language", async () => {
  const t = io();
  assert.equal(await main(["list"], { env: await fixtureEnv(), ...t }), 0);
  assert.match(t.out.join(""), /working\s+demo-93\s+Release checklist\s+\/w\/demo/);
  const t2 = io();
  assert.equal(await main(["list", "--lang", "es"], { env: await fixtureEnv(), ...t2 }), 0);
  assert.match(t2.out.join(""), /trabajando\s+demo-93/);
});

test("an unknown command returns 2 and prints usage on stderr", async () => {
  const t = io();
  assert.equal(await main(["nope"], { env: await fixtureEnv(), ...t }), 2);
  assert.match(t.err.join(""), /remote-sessions list/);
  assert.equal(t.out.join(""), "");
  const t2 = io();
  assert.equal(await main(["open", "sid"], { env: await fixtureEnv(), ...t2 }), 2);
});

test("move with an unknown session returns 1 and not_found", async () => {
  const t = io();
  assert.equal(await main(["move", "other"], { env: await fixtureEnv(), ...t }), 1);
  assert.deepEqual(JSON.parse(t.out.join("")), { ok: false, reason: "not_found", detail: "the session is no longer among the live remote sessions" });
});

test("move without an id returns 2", async () => {
  const t = io();
  assert.equal(await main(["move"], { env: await fixtureEnv(), ...t }), 2);
});

test("move waits until the remote process ends (archived in the app) and says what to open", async () => {
  const env = await fixtureEnv();
  let polls = 0;
  const sleep = async () => { if (++polls === 3) await rm(join(env.REMOTE_SESSIONS_PROC_ROOT, "11"), { recursive: true }); };
  const t = io();
  assert.equal(await main(["move", "sid"], { env, sleep, ...t }), 0);
  assert.equal(polls, 3);
  assert.deepEqual(JSON.parse(t.out.join("")), { ok: true, cwd: "/w/demo", argv: ["claude", "--resume", "sid"] });
});

test("move gives up if nobody archives it, and never says what to open", async () => {
  const t = io();
  assert.equal(await main(["move", "sid", "--lang", "es"], { env: await fixtureEnv(), sleep: async () => {}, moveTimeoutMs: 3000, ...t }), 1);
  assert.deepEqual(JSON.parse(t.out.join("")), { ok: false, reason: "still_running", detail: "sigue corriendo: archivala primero en la app de Claude" });
});

test("move tells a person at a terminal what to do; the panel (no TTY) gets only JSON", async () => {
  const env = await fixtureEnv();
  const t = io();
  t.stderr.isTTY = true;
  await main(["move", "sid"], { env, sleep: async () => {}, moveTimeoutMs: 1000, ...t });
  assert.match(t.err.join(""), /Archive this session in the Claude app/);
  const t2 = io();
  await main(["move", "sid"], { env, sleep: async () => {}, moveTimeoutMs: 1000, ...t2 });
  assert.equal(t2.err.join(""), "");
});

test("watch shows the conversation and ends when stopped; without a conversation it returns 1", async () => {
  const t = io();
  const env = await fixtureEnv();
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 50);
  assert.equal(await main(["watch", "sid"], { env, ...t, signal: stop.signal }), 0);
  assert.match(t.out.join(""), /› run the tests/);
  assert.match(t.out.join(""), /● Running npm test/);
  const t2 = io();
  assert.equal(await main(["watch", "missing"], { env, ...t2 }), 1);
  assert.match(t2.err.join(""), /Couldn't find/);
});

const CLOUD = { id: "session_cloud1", title: "Fix the broken links", state: "waiting", needsAction: "Pick a fix", url: "https://claude.ai/code/session_cloud1", kind: "anthropic_cloud", connected: false, updatedAt: 9 };
const loginOn = (env) => ({ ...env, REMOTE_SESSIONS_USE_CLAUDE_LOGIN: "1" });

test("with the Claude login, list --json adds the cloud list, without this computer's own sessions", async () => {
  const env = loginOn(await fixtureEnv());
  let asked;
  const cloud = async (o) => { asked = o; return { sessions: [CLOUD], error: null }; };
  const t = io();
  assert.equal(await main(["list", "--json", "--fresh"], { env, cloud, ...t }), 0);
  const data = JSON.parse(t.out.join(""));
  assert.equal(data.archive, "auto");
  assert.deepEqual(data.cloud, [CLOUD]);
  assert.equal(data.cloudError, null);
  assert.deepEqual(asked, { localIds: ["session_x"], localEnvironments: [], fresh: true });
  const t2 = io();
  await main(["list"], { env, cloud, ...t2 });
  assert.match(t2.out.join(""), /In the cloud:\nwaiting \(needs you\)  Fix the broken links  session_cloud1/);
});

test("the cloud list is told which Remote Control servers run here, from their bridge pointers", async () => {
  const env = loginOn(await fixtureEnv());
  // Server 10 is alive in the fixture; its stat has no start time, so liveness and argv decide.
  await writeFile(join(env.REMOTE_SESSIONS_CLAUDE_DIR, "projects", "-w-demo", "bridge-pointer.json"),
    JSON.stringify({ environmentId: "env_demo", sessionId: "session_ready", pid: 10, procStart: "5000", dir: "/w/demo" }));
  let asked;
  const cloud = async (o) => { asked = o; return { sessions: [], error: null }; };
  assert.equal(await main(["list", "--json"], { env, cloud, ...io() }), 0);
  assert.deepEqual(asked, { localIds: ["session_x"], localEnvironments: ["env_demo"], fresh: false });
});

test("a cloud failure is a translated message next to the local list, never an error exit", async () => {
  const env = loginOn(await fixtureEnv({ REMOTE_SESSIONS_LANG: "es" }));
  const t = io();
  assert.equal(await main(["list", "--json"], { env, cloud: async () => ({ sessions: [], error: "api_login_expired" }), ...t }), 0);
  const data = JSON.parse(t.out.join(""));
  assert.equal(data.sessions.length, 1);
  assert.equal(data.cloudError, "el login de Claude Code venció: abrí `claude` una vez para renovarlo");
  const t2 = io();
  assert.equal(await main(["list", "--json"], { env, cloud: async () => { throw new Error("boom"); }, ...t2 }), 0);
  assert.equal(JSON.parse(t2.out.join("")).cloudError, "no se pudo conectar con la API de sesiones");
});

test("with the Claude login, move archives the remote id, waits for the process and says what to open", async () => {
  const env = loginOn(await fixtureEnv());
  const archived = [];
  const archive = async (id) => { archived.push(id); await rm(join(env.REMOTE_SESSIONS_PROC_ROOT, "11"), { recursive: true }); };
  const t = io();
  t.stderr.isTTY = true;
  assert.equal(await main(["move", "sid"], { env, archive, sleep: async () => {}, ...t }), 0);
  assert.deepEqual(archived, ["session_x"]);
  assert.deepEqual(JSON.parse(t.out.join("")), { ok: true, cwd: "/w/demo", argv: ["claude", "--resume", "sid"] });
  assert.match(t.err.join(""), /Archiving the session/);
});

test("a failed archive never says what to open, and explains why", async () => {
  const env = loginOn(await fixtureEnv());
  const t = io();
  const archive = async () => { throw Object.assign(new Error("api_status"), { code: "api_status", status: 403 }); };
  assert.equal(await main(["move", "sid"], { env, archive, sleep: async () => {}, ...t }), 1);
  assert.deepEqual(JSON.parse(t.out.join("")), { ok: false, reason: "archive_failed", detail: "the sessions API answered 403" });
});

test("archive takes a live local session or one from the cloud list, nothing else", async () => {
  const env = loginOn(await fixtureEnv());
  const archived = [];
  const deps = { env, archive: async (id) => void archived.push(id), cloud: async () => ({ sessions: [CLOUD], error: null }) };
  for (const id of ["sid", "session_cloud1"]) {
    const t = io();
    assert.equal(await main(["archive", id], { ...deps, ...t }), 0);
    assert.deepEqual(JSON.parse(t.out.join("")), { ok: true });
  }
  assert.deepEqual(archived, ["session_x", "session_cloud1"]);
  for (const id of ["session_other", "../x"]) {
    const t = io();
    assert.equal(await main(["archive", id], { ...deps, ...t }), 1);
    assert.equal(JSON.parse(t.out.join("")).reason, "not_found");
  }
  assert.equal(archived.length, 2);
});

test("with the Claude login off, archive refuses and move waits for the app", async () => {
  const env = await fixtureEnv();
  let called = false;
  const t = io();
  assert.equal(await main(["archive", "sid"], { env, archive: async () => { called = true; }, ...t }), 1);
  assert.equal(JSON.parse(t.out.join("")).reason, "login_off");
  const t2 = io();
  await main(["move", "sid"], { env, archive: async () => { called = true; }, sleep: async () => {}, moveTimeoutMs: 1000, ...t2 });
  assert.equal(called, false);
  assert.equal(JSON.parse(t2.out.join("")).reason, "still_running");
});

test("a session with an empty conversation is marked unused and left out of the table", async () => {
  const env = await fixtureEnv();
  await writeFile(join(env.REMOTE_SESSIONS_CLAUDE_DIR, "projects", "-w-demo", "sid.jsonl"), "");
  const t = io();
  await main(["list", "--json"], { env, ...t });
  const [s] = JSON.parse(t.out.join("")).sessions;
  assert.deepEqual([s.used, s.title], [false, null]);
  const t2 = io();
  await main(["list"], { env, ...t2 });
  assert.equal(t2.out.join(""), "No Remote Control sessions in use.\n");
});

test("doctor says where it looks and what it found", async () => {
  const env = await fixtureEnv();
  const t = io();
  assert.equal(await main(["doctor"], { env, ...t }), 0);
  const text = t.out.join("");
  assert.match(text, /Claude folder\s+\S+ \(from REMOTE_SESSIONS_CLAUDE_DIR\)/);
  assert.match(text, /Session registry\s+\S+ \(1 files\)/);
  assert.match(text, /Conversations\s+\S+ \(1 files\)/);
  assert.match(text, /Language\s+en \(from REMOTE_SESSIONS_LANG\)/);
  assert.match(text, /Claude login\s+not used/);
  const t2 = io();
  await main(["doctor"], { env: loginOn(env), ...t2 });
  assert.match(t2.out.join(""), /Claude login\s+\S+\.credentials\.json \(not found\)/);
});
