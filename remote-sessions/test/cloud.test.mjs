import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cloudSessions, forgetCloudSession, sessionUrl, toCloudSession } from "../src/cloud.mjs";

const raw = (over = {}) => ({
  id: "session_a", title: "Release checklist", session_status: "idle", status_bucket: "done",
  session_url: "https://claude.ai/code/session_a", updated_at: "2026-01-02T00:00:00Z", environment_kind: "anthropic_cloud",
  ...over,
});

const cacheIn = async () => join(await mkdtemp(join(tmpdir(), "rs-cloud-")), "c", "cloud.json");

test("toCloudSession keeps what the panel shows, and drops archived or unusable entries", () => {
  assert.deepEqual(toCloudSession(raw()), {
    id: "session_a", title: "Release checklist", state: "done", needsAction: "", url: "https://claude.ai/code/session_a",
    kind: "anthropic_cloud", connected: false, environment: null, updatedAt: Date.parse("2026-01-02T00:00:00Z"),
  });
  assert.equal(toCloudSession(raw({ environment_id: "env_demo" })).environment, "env_demo");
  assert.equal(toCloudSession(raw({ environment_id: "" })).environment, null);
  assert.equal(toCloudSession(raw({ session_status: "running" })).state, "working");
  assert.equal(toCloudSession(raw({ status_bucket: "failed" })).state, "failed");
  const waiting = toCloudSession(raw({ post_turn_summary: { needs_action: "Pick  a\nfix" } }));
  assert.deepEqual([waiting.state, waiting.needsAction], ["waiting", "Pick a fix"]);
  assert.equal(toCloudSession(raw({ title: "", post_turn_summary: {} })).title, null);
  for (const bad of [null, "x", raw({ id: "../x" }), raw({ session_status: "archived" })]) assert.equal(toCloudSession(bad), null);
});

test("a session's address is always a claude.ai one", () => {
  assert.equal(sessionUrl("session_a", "https://claude.ai/code/session_a?x=1"), "https://claude.ai/code/session_a?x=1");
  for (const bad of ["http://claude.ai/x", "https://claude.ai.evil.example/x", "https://claude.ai/x y", "https://claude.ai/x\"&y", 7, ""]) {
    assert.equal(sessionUrl("session_a", bad), "https://claude.ai/code/session_a");
  }
});

test("cloudSessions leaves out this computer's sessions and disconnected Remote Control ones, newest first", async () => {
  const cacheFile = await cacheIn();
  const list = async () => [
    raw({ id: "session_old", updated_at: "2026-01-01T00:00:00Z" }),
    raw({ id: "session_new", updated_at: "2026-01-03T00:00:00Z" }),
    raw({ id: "session_here", environment_kind: "bridge", connection_status: "connected" }),
    raw({ id: "session_dead", environment_kind: "bridge", connection_status: "disconnected" }),
    raw({ id: "session_otherpc", environment_kind: "bridge", connection_status: "connected" }),
  ];
  const { sessions, error } = await cloudSessions({ cacheFile, list, localIds: ["session_here"], now: () => 1000 });
  assert.equal(error, null);
  // session_otherpc has the default date (2026-01-02), between the other two.
  assert.deepEqual(sessions.map((s) => s.id), ["session_new", "session_otherpc", "session_old"]);
});

test("cloudSessions leaves out sessions hosted by a Remote Control server running here, even with no process of their own", async () => {
  const cacheFile = await cacheIn();
  const bridge = (id, env) => raw({ id, environment_kind: "bridge", connection_status: "connected", environment_id: env });
  const list = async () => [
    bridge("session_ready", "env_here"), // the session the server keeps ready, its process already gone
    bridge("session_otherpc", "env_otherpc"),
    bridge("session_terminal", ""), // a terminal with /remote-control: no environment
    raw({ id: "session_web" }),
  ];
  const { sessions } = await cloudSessions({ cacheFile, list, localEnvironments: ["env_here", ""], now: () => 1 });
  assert.deepEqual(sessions.map((s) => s.id).sort(), ["session_otherpc", "session_terminal", "session_web"]);
});

test("a cache written before environments were kept still works, and is filtered once asked again", async () => {
  const cacheFile = await cacheIn();
  await mkdir(dirname(cacheFile), { recursive: true });
  const old = { id: "session_old", title: null, state: "done", needsAction: "", url: "https://claude.ai/code/session_old", kind: "bridge", connected: true, updatedAt: 1 };
  await writeFile(cacheFile, JSON.stringify({ at: 1, sessions: [old] }));
  const kept = await cloudSessions({ cacheFile, localEnvironments: ["env_here"], now: () => 2 });
  assert.deepEqual(kept.sessions.map((s) => s.id), ["session_old"]);
  const list = async () => [raw({ id: "session_old", environment_kind: "bridge", connection_status: "connected", environment_id: "env_here" })];
  const fresh = await cloudSessions({ cacheFile, list, localEnvironments: ["env_here"], now: () => 3, ttlMs: 0 });
  assert.deepEqual(fresh.sessions, []);
});

test("cloudSessions answers from the cache within ttl, and asks again with ttl 0", async () => {
  const cacheFile = await cacheIn();
  let asked = 0;
  const list = async () => { asked++; return [raw()]; };
  await cloudSessions({ cacheFile, list, now: () => 1000 });
  await cloudSessions({ cacheFile, list, now: () => 2000 });
  assert.equal(asked, 1);
  await cloudSessions({ cacheFile, list, now: () => 3000, ttlMs: 0 });
  assert.equal(asked, 2);
});

test("after a failure it keeps the last list, reports the code, and waits before trying again", async () => {
  const cacheFile = await cacheIn();
  await cloudSessions({ cacheFile, list: async () => [raw()], now: () => 0 });
  let asked = 0;
  const failing = async () => { asked++; throw Object.assign(new Error("api_login_expired"), { code: "api_login_expired" }); };
  const first = await cloudSessions({ cacheFile, list: failing, now: () => 40_000 });
  assert.deepEqual([first.sessions.length, first.error], [1, "api_login_expired"]);
  const second = await cloudSessions({ cacheFile, list: failing, now: () => 45_000 });
  assert.deepEqual([second.error, asked], ["api_login_expired", 1]);
  const odd = await cloudSessions({ cacheFile: await cacheIn(), list: async () => { throw new Error("boom"); }, now: () => 1 });
  assert.equal(odd.error, "api_unreachable");
});

test("forgetCloudSession drops a just-archived session from the cache", async () => {
  const cacheFile = await cacheIn();
  await cloudSessions({ cacheFile, list: async () => [raw(), raw({ id: "session_b" })], now: () => 1 });
  await forgetCloudSession("session_a", { cacheFile });
  const { sessions } = await cloudSessions({ cacheFile, list: async () => [], now: () => 2 });
  assert.deepEqual(sessions.map((s) => s.id), ["session_b"]);
  await forgetCloudSession("session_a", { cacheFile: "/does/not/exist/c.json" }); // never throws
});

test("the cache holds only what the panel shows", async () => {
  const cacheFile = await cacheIn();
  await cloudSessions({ cacheFile, list: async () => [raw({ secret_field: "fixture-token-not-real" })], now: () => 1 });
  assert.doesNotMatch(await readFile(cacheFile, "utf8"), /fixture-token-not-real|secret_field/);
});
