import { test } from "node:test";
import assert from "node:assert/strict";
import { moveSession } from "../src/move.mjs";

const SESSION = { sessionId: "sid", bridgeSessionId: "session_01A", pid: 11, cwd: "/w/demo", name: "demo-93", status: "idle" };

function doubles({ sessions = [SESSION], aliveFor = 2 } = {}) {
  const calls = [];
  let checks = 0;
  return {
    calls,
    deps: {
      list: async () => sessions,
      isAlive: (pid) => (calls.push(["alive?", pid]), ++checks <= aliveFor),
      sleep: async (ms) => void calls.push(["sleep", ms]),
      timeoutMs: 1000,
      pollMs: 100,
    },
  };
}

test("waits for the remote process to end (archived in the app) and only then says what to open", async () => {
  const d = doubles();
  assert.deepEqual(await moveSession("sid", d.deps), { ok: true, cwd: "/w/demo", argv: ["claude", "--resume", "sid"] });
  assert.deepEqual(d.calls, [["alive?", 11], ["sleep", 100], ["alive?", 11], ["sleep", 100], ["alive?", 11]]);
});

test("not_found when the session is no longer listed", async () => {
  const d = doubles({ sessions: [] });
  assert.deepEqual(await moveSession("sid", d.deps), { ok: false, reason: "not_found", code: "not_found" });
  assert.deepEqual(d.calls, []);
});

test("still_running when nobody archived it before the deadline; never returns argv", async () => {
  const d = doubles({ aliveFor: Infinity });
  assert.deepEqual(await moveSession("sid", d.deps), { ok: false, reason: "still_running", code: "still_running" });
  assert.equal(d.calls.filter((c) => c[0] === "sleep").length, 10);
});

test("isAlive may be async", async () => {
  const d = doubles();
  const isAlive = d.deps.isAlive;
  d.deps.isAlive = async (pid) => isAlive(pid);
  assert.equal((await moveSession("sid", d.deps)).ok, true);
});

test("with archive: archives the remote id first, then waits for the process and says what to open", async () => {
  const d = doubles({ aliveFor: 1 });
  const deps = { ...d.deps, archive: async (id) => void d.calls.push(["archive", id]) };
  assert.deepEqual(await moveSession("sid", deps), { ok: true, cwd: "/w/demo", argv: ["claude", "--resume", "sid"] });
  assert.deepEqual(d.calls[0], ["archive", "session_01A"]);
});

test("with archive: a failed archive never waits nor says what to open; the API code and status come back", async () => {
  const d = doubles();
  const archive = async () => { throw Object.assign(new Error("api_status"), { code: "api_status", status: 500 }); };
  assert.deepEqual(await moveSession("sid", { ...d.deps, archive }), { ok: false, reason: "archive_failed", code: "api_status", status: 500 });
  assert.deepEqual(d.calls, []);
  const odd = await moveSession("sid", { ...d.deps, archive: async () => { throw new Error("boom"); } });
  assert.deepEqual(odd, { ok: false, reason: "archive_failed", code: "api_unreachable" });
});

test("with archive: no remote id means it can't be archived; a process that doesn't stop gives not_stopped", async () => {
  const d = doubles({ sessions: [{ ...SESSION, bridgeSessionId: null }] });
  let archived = false;
  assert.deepEqual(await moveSession("sid", { ...d.deps, archive: async () => { archived = true; } }), { ok: false, reason: "no_remote_id", code: "no_remote_id" });
  assert.equal(archived, false);
  const stuck = doubles({ aliveFor: Infinity });
  const r = await moveSession("sid", { ...stuck.deps, archive: async () => {}, archivedTimeoutMs: 300 });
  assert.deepEqual(r, { ok: false, reason: "not_stopped", code: "not_stopped" });
});
