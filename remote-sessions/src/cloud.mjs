import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isRemoteId, listSessions } from "./api.mjs";

// "In the cloud": the account's sessions that don't run on this computer (Claude Code on the web, and
// Remote Control sessions connected from another machine). They come from the sessions API (api.mjs):
// everything here tolerates missing fields and, when the API fails, returns what was last known.
// The cache holds only what the panel shows: never the token.

/**
 * @typedef {{
 *   id: string,
 *   title: string | null,
 *   state: "working" | "waiting" | "done" | "failed",
 *   needsAction: string,
 *   url: string,
 *   kind: string,
 *   connected: boolean,
 *   environment: string | null,
 *   updatedAt: number | null,
 * }} CloudSession
 * @typedef {{ at: number, sessions: CloudSession[], failedAt?: number, failure?: string }} Cache
 */

/** @param {unknown} v */
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** The address of a session on claude.ai; only ever a claude.ai one. */
export const sessionUrl = (/** @type {string} */ id, /** @type {unknown} */ given) => {
  const url = str(given);
  return /^https:\/\/claude\.ai\/[\w\-./?=&%]*$/.test(url) ? url : `https://claude.ai/code/${id}`;
};

/**
 * From the API's shape to the panel's. Null when it isn't usable or is archived.
 * @param {any} raw
 * @returns {CloudSession | null}
 */
export function toCloudSession(raw) {
  if (!raw || typeof raw !== "object" || !isRemoteId(raw.id) || raw.session_status === "archived") return null;
  const needsAction = str(raw.post_turn_summary?.needs_action);
  const bucket = str(raw.status_bucket);
  const state = raw.session_status === "running" || bucket === "working" ? "working"
    : bucket === "failed" ? "failed"
    : bucket === "blocked" || needsAction ? "waiting"
    : "done";
  const updatedAt = Date.parse(raw.updated_at);
  return {
    id: raw.id,
    title: str(raw.title) || str(raw.post_turn_summary?.title) || null,
    state,
    needsAction: state === "working" ? "" : needsAction.replace(/\s+/g, " ").slice(0, 200),
    url: sessionUrl(raw.id, raw.session_url),
    kind: str(raw.environment_kind) || "unknown",
    connected: raw.connection_status === "connected",
    // The Remote Control server (environment) hosting it; empty for terminals and cloud sessions.
    environment: str(raw.environment_id) || null,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : null,
  };
}

/** @param {string} cacheFile @returns {Promise<Cache | null>} */
async function readCache(cacheFile) {
  try {
    const data = JSON.parse(await readFile(cacheFile, "utf8"));
    return Array.isArray(data?.sessions) && Number.isFinite(data.at) ? data : null;
  } catch {
    return null;
  }
}

/** @param {string} cacheFile @param {Cache} cache */
async function writeCache(cacheFile, cache) {
  try {
    await mkdir(path.dirname(cacheFile), { recursive: true });
    await writeFile(`${cacheFile}.tmp`, JSON.stringify(cache), { mode: 0o600 });
    await chmod(`${cacheFile}.tmp`, 0o600);
    await rename(`${cacheFile}.tmp`, cacheFile);
  } catch {
    // Without a cache it asks again next time.
  }
}

/**
 * { sessions, error }: the account's unarchived sessions that don't run on this computer: neither with
 * a live process here (`localIds`) nor hosted by a Remote Control server running here
 * (`localEnvironments`). A Remote Control session that isn't connected is a dead record and isn't shown. Never throws. `error` is an
 * `api_*` code, or null. After a failure it doesn't try again for `retryMs` (the panel asks every 5 s,
 * and each try with the network down costs the whole timeout), unless `ttlMs` is 0 (the reload button).
 * @param {{
 *   cacheFile: string,
 *   localIds?: string[],
 *   localEnvironments?: string[],
 *   list?: () => Promise<unknown[]>,
 *   now?: () => number,
 *   ttlMs?: number,
 *   retryMs?: number,
 * }} options
 * @returns {Promise<{ sessions: CloudSession[], error: string | null }>}
 */
export async function cloudSessions({ cacheFile, localIds = [], localEnvironments = [], list = () => Promise.reject(new Error("no list")), now = Date.now, ttlMs = 30_000, retryMs = 30_000 }) {
  let cache = await readCache(cacheFile);
  /** @type {string | null} */
  let error = null;
  const sinceFailure = now() - (cache?.failedAt ?? -Infinity);
  if (cache && ttlMs > 0 && sinceFailure >= 0 && sinceFailure < retryMs) {
    error = typeof cache.failure === "string" ? cache.failure : "api_unreachable";
  } else if (!cache || now() - cache.at >= ttlMs) {
    try {
      const all = await list();
      cache = { at: now(), sessions: all.map(toCloudSession).filter((s) => s !== null) };
    } catch (e) {
      const code = /** @type {{ code?: unknown }} */ (e)?.code;
      error = typeof code === "string" && code.startsWith("api_") ? code : "api_unreachable";
      cache = { at: cache?.at ?? 0, sessions: cache?.sessions ?? [], failedAt: now(), failure: error };
    }
    await writeCache(cacheFile, cache);
  }
  const local = new Set(localIds);
  const here = new Set(localEnvironments.filter(Boolean));
  // A cache written before `environment` existed lacks it: those sessions are kept until the next ask.
  const isHere = (/** @type {CloudSession} */ s) => typeof s.environment === "string" && here.has(s.environment);
  const sessions = (cache?.sessions ?? [])
    .filter((s) => !local.has(s.id) && !isHere(s) && (s.kind !== "bridge" || s.connected))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return { sessions, error };
}

/**
 * Drops a session from the cache (just archived), so it stops showing without waiting for the API.
 * Never throws.
 * @param {string} id
 * @param {{ cacheFile: string }} where
 */
export async function forgetCloudSession(id, { cacheFile }) {
  const cache = await readCache(cacheFile);
  if (cache) await writeCache(cacheFile, { ...cache, sessions: cache.sessions.filter((s) => s?.id !== id) });
}

/**
 * The cloud list as the CLI uses it: the API with the saved login, the cache, and this computer's
 * own sessions left out.
 * @param {{ credentialsFile: string, cacheFile: string }} config
 * @param {{ localIds: string[], localEnvironments?: string[], fresh?: boolean, fetch?: import("./api.mjs").Fetch }} options
 */
export function accountCloud({ credentialsFile, cacheFile }, { localIds, localEnvironments = [], fresh = false, fetch }) {
  return cloudSessions({
    cacheFile,
    localIds,
    localEnvironments,
    list: () => listSessions({ credentialsFile, ...(fetch ? { fetch } : {}) }),
    ...(fresh ? { ttlMs: 0 } : {}),
  });
}
