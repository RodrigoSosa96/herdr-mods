import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * @typedef {{
 *   sessionId: string,
 *   bridgeSessionId: string | null,
 *   pid: number,
 *   cwd: string | null,
 *   name: string | null,
 *   status: "idle" | "busy" | "unknown",
 *   updatedAt: number | null,
 *   server: string | null,
 * }} RemoteSession
 * @typedef {(pids: number[]) => Promise<import("./procs.mjs").Processes>} ProcessReader
 */

/** @param {string[]} argv */
function serverName(argv) {
  const i = argv.indexOf("--name");
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

/** @param {unknown} v */
const text = (v) => (typeof v === "string" && v ? v : null);

/**
 * Entries of Claude Code's session registry (`<claude folder>/sessions/<pid>.json`). It is an
 * internal format: anything unreadable is skipped, never thrown.
 * @param {string} sessionsDir
 * @returns {Promise<Record<string, any>[]>}
 */
async function registry(sessionsDir) {
  const files = await readdir(sessionsDir).catch(() => []);
  const out = [];
  for (const file of files) {
    if (!/^\d+\.json$/.test(file)) continue;
    try {
      const entry = JSON.parse(await readFile(join(sessionsDir, file), "utf8"));
      if (entry && typeof entry === "object" && Number.isInteger(entry.pid)) out.push(entry);
    } catch {
      // broken file: skipped
    }
  }
  return out;
}

/**
 * Live Claude Code sessions whose process is a child of `claude remote-control`.
 * @param {{ sessionsDir: string, processes: ProcessReader }} where
 * @returns {Promise<RemoteSession[]>}
 */
export async function listRemoteSessions({ sessionsDir, processes }) {
  const candidates = (await registry(sessionsDir)).filter((e) => e.entrypoint === "sdk-cli" && text(e.sessionId));
  if (candidates.length === 0) return [];
  const procs = await processes(candidates.map((e) => e.pid));
  /** @type {RemoteSession[]} */
  const out = [];
  for (const entry of candidates) {
    const ppid = await procs.parentOf(entry.pid);
    if (ppid === null) continue;
    const parent = await procs.argvOf(ppid);
    if (!parent || !parent.includes("remote-control")) continue;
    out.push({
      sessionId: entry.sessionId,
      bridgeSessionId: text(entry.bridgeSessionId),
      pid: entry.pid,
      cwd: text(entry.cwd),
      name: text(entry.name),
      status: entry.status === "idle" || entry.status === "busy" ? entry.status : "unknown",
      updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : null,
      server: serverName(parent),
    });
  }
  return out.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

/**
 * Remote ids (`bridgeSessionId`) of every Claude Code session with a live process on this computer:
 * Remote Control children and terminals connected with `/remote-control` alike. The cloud list leaves
 * these out, since they run here.
 * @param {{ sessionsDir: string, processes: ProcessReader }} where
 * @returns {Promise<string[]>}
 */
export async function localBridgeIds({ sessionsDir, processes }) {
  const entries = (await registry(sessionsDir)).filter((e) => text(e.bridgeSessionId));
  if (entries.length === 0) return [];
  const procs = await processes(entries.map((e) => e.pid));
  /** @type {string[]} */
  const ids = [];
  for (const entry of entries) if (await procs.isAlive(entry.pid)) ids.push(entry.bridgeSessionId);
  return ids;
}

/**
 * Environment ids of the `claude remote-control` servers running on this computer. Each server writes
 * `<claude folder>/projects/<folder>/bridge-pointer.json` (`environmentId`, `pid`, `procStart`, …), and
 * every session it hosts carries that environment in the sessions API, even once the session's own
 * process has exited (the session each server keeps ready does that after a few idle seconds). A
 * pointer counts only while its `pid` is a live `remote-control` process that started when the pointer
 * says (a reused pid doesn't). It is an internal format: anything unreadable is skipped, never thrown.
 * @param {{ projectsDir: string, processes: ProcessReader }} where
 * @returns {Promise<string[]>}
 */
export async function localEnvironments({ projectsDir, processes }) {
  const folders = await readdir(projectsDir).catch(() => []);
  const pointers = (await Promise.all(folders.map(async (folder) => {
    try {
      const p = JSON.parse(await readFile(join(projectsDir, folder, "bridge-pointer.json"), "utf8"));
      const environmentId = text(p?.environmentId);
      if (!environmentId || !Number.isInteger(p.pid) || p.pid <= 0) return null;
      const procStart = typeof p.procStart === "string" || Number.isInteger(p.procStart) ? String(p.procStart) : null;
      return { environmentId, pid: /** @type {number} */ (p.pid), procStart };
    } catch {
      return null; // no pointer in this folder, or a broken one
    }
  }))).filter((p) => p !== null);
  if (pointers.length === 0) return [];
  const procs = await processes(pointers.map((p) => p.pid));
  /** @type {Set<string>} */
  const ids = new Set();
  for (const p of pointers) {
    if (!(await procs.isAlive(p.pid))) continue;
    if (!(await procs.argvOf(p.pid))?.includes("remote-control")) continue;
    const started = await procs.startOf(p.pid);
    if (p.procStart !== null && started !== null && started !== p.procStart) continue;
    ids.add(p.environmentId);
  }
  return [...ids];
}
