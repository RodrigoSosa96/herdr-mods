import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessToken, archiveSession, isRemoteId, listSessions, withDeadline } from "../src/api.mjs";

// Not shaped like a real token on purpose.
const TOKEN = "fixture-token-not-real";

/** A credentials file in a temp folder. `oauth` undefined: a file with no login in it. */
async function creds(oauth) {
  const dir = await mkdtemp(join(tmpdir(), "rs-api-"));
  const path = join(dir, "credentials.json");
  await writeFile(path, JSON.stringify(oauth === undefined ? {} : { claudeAiOauth: oauth }));
  return path;
}

/** A fetch double that records calls and answers `replies` in order. */
function fakeFetch(replies) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([url, init]);
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  return { fetch, calls };
}

const codeOf = (code) => (e) => e.code === code && !String(e.message).includes(TOKEN);

test("isRemoteId accepts only the API's session ids", () => {
  for (const ok of ["session_01Abc", "cse_xyz9"]) assert.ok(isRemoteId(ok));
  for (const bad of ["../x", "session_", "session_a/b", "sid", "", null, 7, "session_a?x=1"]) assert.ok(!isRemoteId(bad), String(bad));
});

test("accessToken reads the saved login; no login, expired or broken file give codes, never the token", async () => {
  assert.equal(await accessToken(await creds({ accessToken: TOKEN, expiresAt: 2000 }), { now: () => 1000 }), TOKEN);
  await assert.rejects(accessToken(await creds(undefined)), codeOf("api_no_login"));
  await assert.rejects(accessToken("/does/not/exist"), codeOf("api_no_login"));
  await assert.rejects(accessToken(await creds({ accessToken: TOKEN, expiresAt: 5 }), { now: () => 10 }), codeOf("api_login_expired"));
  const broken = await creds(undefined);
  await writeFile(broken, "{ not json");
  await assert.rejects(accessToken(broken), codeOf("api_no_login"));
});

test("archiveSession POSTs to the archive endpoint of that id, with the login and the beta header", async () => {
  const { fetch, calls } = fakeFetch([{ status: 200, body: {} }]);
  await archiveSession("session_01A", { credentialsFile: await creds({ accessToken: TOKEN, expiresAt: 2000 }), fetch, now: () => 1 });
  assert.equal(calls.length, 1);
  const [url, init] = calls[0];
  assert.equal(url, "https://api.anthropic.com/v1/sessions/session_01A/archive");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(init.headers["anthropic-beta"], "ccr-byoc-2025-07-29");
});

test("archiveSession checks the id before reading the login or building a URL", async () => {
  let read = false;
  const { fetch, calls } = fakeFetch([{ status: 200 }]);
  const readFile = async () => { read = true; return "{}"; };
  await assert.rejects(archiveSession("../x", { credentialsFile: "/x", fetch, readFile }), codeOf("api_bad_id"));
  assert.equal(read, false);
  assert.equal(calls.length, 0);
});

test("archiveSession without a login never goes to the network; API and network errors carry no token", async () => {
  const { fetch, calls } = fakeFetch([{ status: 200 }]);
  await assert.rejects(archiveSession("session_01A", { credentialsFile: await creds(undefined), fetch }), codeOf("api_no_login"));
  assert.equal(calls.length, 0);
  const file = await creds({ accessToken: TOKEN, expiresAt: 50 });
  const http = fakeFetch([{ status: 403 }]);
  await assert.rejects(archiveSession("session_01A", { credentialsFile: file, fetch: http.fetch, now: () => 1 }), (e) => codeOf("api_status")(e) && e.status === 403);
  const down = fakeFetch([new Error(`failed with ${TOKEN}`)]);
  await assert.rejects(archiveSession("session_01A", { credentialsFile: file, fetch: down.fetch, now: () => 1 }), codeOf("api_unreachable"));
  await assert.rejects(archiveSession("session_01A", { credentialsFile: file, fetch: http.fetch, now: () => 1, probe: async () => false }), codeOf("api_unreachable"));
});

test("listSessions follows the pages and stops at has_more false; a bad answer is a code", async () => {
  const { fetch, calls } = fakeFetch([
    { status: 200, body: { data: [{ id: "session_a" }], has_more: true, last_id: "session_a" } },
    { status: 200, body: { data: [{ id: "session_b" }], has_more: false } },
  ]);
  const file = await creds({ accessToken: TOKEN, expiresAt: 50 });
  assert.deepEqual(await listSessions({ credentialsFile: file, fetch, now: () => 1 }), [{ id: "session_a" }, { id: "session_b" }]);
  assert.equal(calls[0][0], "https://api.anthropic.com/v1/sessions?limit=100");
  assert.equal(calls[1][0], "https://api.anthropic.com/v1/sessions?limit=100&after_id=session_a");
  const odd = fakeFetch([{ status: 200, body: { nope: true } }]);
  await assert.rejects(listSessions({ credentialsFile: file, fetch: odd.fetch, now: () => 1 }), codeOf("api_bad_answer"));
});

test("withDeadline stops waiting for work that doesn't return", async () => {
  await assert.rejects(withDeadline(20, () => new Promise(() => {})), (e) => e.code === "api_unreachable" && e.deadline === true);
  assert.equal(await withDeadline(1000, async () => 7), 7);
});
