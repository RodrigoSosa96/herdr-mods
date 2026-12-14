import { readFile as fsReadFile } from "node:fs/promises";
import { Resolver } from "node:dns/promises";

// The ONLY module that reads Claude Code's login and goes to the network (test/offline.test.mjs keeps
// it that way). It calls the sessions API the Claude apps and Claude Code use internally: undocumented,
// seen on Claude Code 2.1.345 to 2.1.347. If an update changes it, this is the file to touch.
//
// The access token is read from Claude Code's credentials file on each call, used for one request,
// and never printed, logged, cached or sent anywhere but api.anthropic.com. The refresh token isn't
// touched: when the access token has expired, Claude Code renews it the next time it runs.

const BASE_URL = "https://api.anthropic.com";
const BETA = "ccr-byoc-2025-07-29";
const ID = /^(session|cse)_[A-Za-z0-9]+$/;

/**
 * An API error with a code for i18n (`api_*`); `status` for HTTP errors. Never carries the token.
 * @typedef {Error & { code: string, status?: number, deadline?: boolean }} ApiError
 */

/**
 * @param {string} code
 * @param {{ status?: number, deadline?: boolean }} [extra]
 * @returns {ApiError}
 */
export const apiError = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

/** A remote session id as the API writes it (`session_…`, `cse_…`). Checked before building any URL. */
export const isRemoteId = (/** @type {unknown} */ id) => typeof id === "string" && ID.test(id);

/**
 * The access token of Claude Code's saved claude.ai login.
 * @param {string} credentialsFile
 * @param {{ now?: () => number, readFile?: (path: string, encoding: "utf8") => Promise<string> }} [deps]
 * @returns {Promise<string>}
 */
export async function accessToken(credentialsFile, { now = Date.now, readFile = fsReadFile } = {}) {
  /** @type {any} */
  let oauth;
  try {
    oauth = JSON.parse(await readFile(credentialsFile, "utf8"))?.claudeAiOauth;
  } catch {
    oauth = undefined;
  }
  if (!oauth || typeof oauth.accessToken !== "string" || !oauth.accessToken) throw apiError("api_no_login");
  if (Number.isFinite(oauth.expiresAt) && oauth.expiresAt <= now()) throw apiError("api_login_expired");
  return oauth.accessToken;
}

/**
 * Runs `work(signal)` for at most `ms`: aborts the request and, if it still doesn't return (a DNS
 * lookup can't be aborted), stops waiting for it.
 * @template T
 * @param {number} ms
 * @param {(signal: AbortSignal) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withDeadline(ms, work) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<never>} */
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(apiError("api_unreachable", { deadline: true })), ms);
  });
  try {
    return await Promise.race([work(AbortSignal.timeout(ms)), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Does DNS answer? Asked before each request because `fetch` resolves names with a system call that
 * can't be aborted: with the network down it takes ~20 s and the process can't exit until it returns.
 * This lookup can be cut short. False only when DNS doesn't answer; any other error lets `fetch` try.
 * @param {{ host?: string, timeoutMs?: number, resolver?: { resolve4: (host: string) => Promise<unknown> } }} [options]
 */
export async function dnsAnswers({ host = "api.anthropic.com", timeoutMs = 1500, resolver = new Resolver({ timeout: timeoutMs, tries: 1 }) } = {}) {
  try {
    await resolver.resolve4(host);
    return true;
  } catch (e) {
    return !["ETIMEOUT", "ECONNREFUSED", "EAI_AGAIN"].includes(/** @type {{ code?: string }} */ (e)?.code ?? "");
  }
}

/** @typedef {(url: string, init: { method?: string, signal?: AbortSignal, headers: Record<string, string>, body?: string }) => Promise<{ ok: boolean, status: number, json: () => Promise<unknown> }>} Fetch */

/**
 * The network check that goes with a `fetch`: the real one for the real fetch, none for a test double.
 * @param {Fetch} fetch
 */
export const probeFor = (fetch) => (fetch === /** @type {unknown} */ (globalThis.fetch) ? () => dnsAnswers() : async () => true);

/** @param {string} token */
const headers = (token) => ({ authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "anthropic-beta": BETA });

/**
 * @typedef {{
 *   credentialsFile: string,
 *   fetch?: Fetch,
 *   now?: () => number,
 *   readFile?: (path: string, encoding: "utf8") => Promise<string>,
 *   probe?: () => Promise<boolean>,
 *   timeoutMs?: number,
 * }} ApiDeps
 */

/**
 * Archives a remote session: the server stops its process for good and the conversation becomes
 * read-only. Throws an ApiError (`api_*`) when it can't.
 * @param {string} id the remote id (`bridgeSessionId` in the registry, or a cloud session's id)
 * @param {ApiDeps} deps
 */
export async function archiveSession(id, { credentialsFile, fetch = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch)), now, readFile, probe = probeFor(fetch), timeoutMs = 10_000 }) {
  if (!isRemoteId(id)) throw apiError("api_bad_id");
  const token = await accessToken(credentialsFile, { now, readFile });
  if (!(await probe())) throw apiError("api_unreachable");
  let res;
  try {
    res = await withDeadline(timeoutMs, (signal) => fetch(`${BASE_URL}/v1/sessions/${id}/archive`, {
      method: "POST",
      signal,
      headers: { ...headers(token), "content-type": "application/json" },
      body: "{}",
    }));
  } catch {
    throw apiError("api_unreachable");
  }
  if (!res.ok) throw apiError("api_status", { status: res.status });
}

/**
 * Every session of the account the API lists, a page at a time (GET /v1/sessions, paged with after_id).
 * Raw objects: the caller keeps what it understands. Throws an ApiError when it can't.
 * @param {ApiDeps & { maxPages?: number }} deps
 * @returns {Promise<unknown[]>}
 */
export async function listSessions({ credentialsFile, fetch = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch)), now, readFile, probe = probeFor(fetch), timeoutMs = 6000, maxPages = 5 }) {
  const token = await accessToken(credentialsFile, { now, readFile });
  if (!(await probe())) throw apiError("api_unreachable");
  return withDeadline(timeoutMs, async (signal) => {
    /** @type {unknown[]} */
    const found = [];
    /** @type {string | null} */
    let afterId = null;
    for (let page = 0; page < maxPages; page++) {
      const query = "limit=100" + (afterId ? `&after_id=${encodeURIComponent(afterId)}` : "");
      let res;
      try {
        res = await fetch(`${BASE_URL}/v1/sessions?${query}`, { signal, headers: headers(token) });
      } catch {
        throw apiError("api_unreachable");
      }
      if (!res.ok) throw apiError("api_status", { status: res.status });
      /** @type {any} */
      const body = await res.json().catch(() => null);
      if (!Array.isArray(body?.data)) throw apiError("api_bad_answer");
      found.push(...body.data);
      if (!body.has_more || typeof body.last_id !== "string" || !body.last_id) break;
      afterId = body.last_id;
    }
    return found;
  });
}
