/**
 * @typedef {"not_found" | "still_running" | "no_remote_id" | "archive_failed" | "not_stopped"} MoveReason
 * @typedef {{ ok: true, cwd: string | null, argv: string[] }
 *   | { ok: false, reason: MoveReason, code: string, status?: number }} MoveResult
 */

/**
 * Moves a remote session to a terminal. Resuming while its process lives would split the
 * conversation, and killing it isn't enough: the server revives it on the next message from the app.
 * Archiving it stops it on the server for good.
 *
 * With `archive` (the sessions API with Claude Code's login), this archives it, waits a few seconds
 * for its process to end and only then says what to open. Without it, the person archives it in the
 * Claude app and this waits up to `timeoutMs` for the process to end.
 * Never returns `argv` while the process lives.
 * @param {string} sessionId
 * @param {{
 *   list: () => Promise<import("./sessions.mjs").RemoteSession[]>,
 *   isAlive: (pid: number) => boolean | Promise<boolean>,
 *   sleep: (ms: number) => Promise<unknown>,
 *   archive?: (bridgeSessionId: string) => Promise<void>,
 *   timeoutMs?: number,
 *   archivedTimeoutMs?: number,
 *   pollMs?: number,
 * }} deps
 * @returns {Promise<MoveResult>}
 */
export async function moveSession(sessionId, { list, isAlive, sleep, archive, timeoutMs = 10 * 60_000, archivedTimeoutMs = 20_000, pollMs = 1000 }) {
  const session = (await list()).find((s) => s.sessionId === sessionId);
  if (!session) return { ok: false, reason: "not_found", code: "not_found" };
  let limit = timeoutMs;
  if (archive) {
    if (!session.bridgeSessionId) return { ok: false, reason: "no_remote_id", code: "no_remote_id" };
    try {
      await archive(session.bridgeSessionId);
    } catch (e) {
      const err = /** @type {{ code?: unknown, status?: unknown }} */ (e);
      const code = typeof err?.code === "string" && err.code.startsWith("api_") ? err.code : "api_unreachable";
      return { ok: false, reason: "archive_failed", code, ...(typeof err?.status === "number" ? { status: err.status } : {}) };
    }
    limit = archivedTimeoutMs;
  }
  for (let waited = 0; await isAlive(session.pid); waited += pollMs) {
    if (waited >= limit) return archive ? { ok: false, reason: "not_stopped", code: "not_stopped" } : { ok: false, reason: "still_running", code: "still_running" };
    await sleep(pollMs);
  }
  return { ok: true, cwd: session.cwd, argv: ["claude", "--resume", sessionId] };
}
