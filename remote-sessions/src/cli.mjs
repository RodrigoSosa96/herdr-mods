import { readdir, stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig } from "./config.mjs";
import { processReader } from "./procs.mjs";
import { listRemoteSessions, localBridgeIds, localEnvironments } from "./sessions.mjs";
import { moveSession } from "./move.mjs";
import { archiveSession, isRemoteId } from "./api.mjs";
import { accountCloud, forgetCloudSession } from "./cloud.mjs";
import { transcriptPath, transcriptTitle } from "./activity.mjs";
import { watchTranscript } from "./watch.mjs";
import { translator } from "./i18n.mjs";

// Reads local files (Claude Code's session registry and transcripts) and the process table. Archiving
// and the cloud list go through api.mjs, the only module that reads Claude Code's login and goes to
// the network, and only while `useClaudeLogin` is on (test/offline.test.mjs keeps that boundary).

/**
 * @typedef {import("./config.mjs").Config} Config
 * @typedef {{ write: (s: string) => unknown, isTTY?: boolean }} Output
 * @typedef {{
 *   env?: Record<string, string | undefined>,
 *   stdout?: Output,
 *   stderr?: Output,
 *   signal?: AbortSignal,
 *   config?: Config,
 *   processes?: import("./sessions.mjs").ProcessReader,
 *   sleep?: (ms: number) => Promise<unknown>,
 *   moveTimeoutMs?: number,
 *   archive?: (remoteId: string) => Promise<void>,
 *   cloud?: (options: { localIds: string[], localEnvironments: string[], fresh: boolean }) => Promise<{ sessions: import("./cloud.mjs").CloudSession[], error: string | null }>,
 * }} Deps
 */

/**
 * Takes `--lang xx` out of argv.
 * @param {string[]} argv
 */
function splitLang(argv) {
  const i = argv.indexOf("--lang");
  if (i < 0) return { args: argv, lang: null };
  return { args: [...argv.slice(0, i), ...argv.slice(i + 2)], lang: argv[i + 1] ?? null };
}

/**
 * Runs one command. Returns the exit code; never throws for expected failures.
 * @param {string[]} argv
 * @param {Deps} [deps]
 * @returns {Promise<number>}
 */
export async function main(argv, deps = {}) {
  const { env = process.env, stdout = process.stdout, stderr = process.stderr, signal } = deps;
  const { args, lang } = splitLang(argv);
  const config = deps.config ?? await loadConfig({ env, lang });
  const t = translator(config.language);
  const processes = deps.processes ?? processReader(config);
  const where = { sessionsDir: config.sessionsDir, processes };
  const [command, ...rest] = args;
  const login = config.useClaudeLogin;
  const archive = deps.archive ?? ((/** @type {string} */ id) => archiveSession(id, { credentialsFile: config.credentialsFile }));
  const cloud = deps.cloud ?? ((/** @type {{ localIds: string[], localEnvironments: string[], fresh: boolean }} */ o) => accountCloud(config, o));
  const forget = (/** @type {string | null} */ id) => (id ? forgetCloudSession(id, { cacheFile: config.cacheFile }).catch(() => {}) : Promise.resolve());
  /** The cloud list without this computer's own sessions. Never throws. */
  const inCloud = async (fresh = false) => {
    try {
      const [localIds, environments] = await Promise.all([
        localBridgeIds(where),
        localEnvironments({ projectsDir: config.projectsDir, processes }),
      ]);
      return await cloud({ localIds, localEnvironments: environments, fresh });
    } catch {
      return { sessions: [], error: "api_unreachable" };
    }
  };
  /** An `api_*` code (or another message code) as text. @param {string} code @param {number} [status] */
  const explain = (code, status) => t(/** @type {import("./i18n.mjs").MessageCode} */ (code), status === undefined ? {} : { status });

  if (command === "list") {
    const fresh = rest.includes("--fresh");
    // The cloud list is asked at the same time as the local one: with a slow network, one after the
    // other would add up both waits.
    const there = login ? inCloud(fresh) : Promise.resolve({ sessions: [], error: null });
    // `used` is false for the session each server keeps ready that nobody has used (empty conversation).
    // The title is the one Claude Code generated and saved in the transcript.
    const sessions = await Promise.all((await listRemoteSessions(where)).map(async (s) => {
      const path = await transcriptPath(s.sessionId, s.cwd, { projectsDir: config.projectsDir }).catch(() => null);
      const size = path ? await stat(path).then((st) => st.size, () => 0) : 0;
      const title = size > 0 ? await transcriptTitle(path).catch(() => null) : null;
      return { ...s, title, used: size > 0 };
    }));
    const { sessions: cloudList, error: cloudCode } = await there;
    if (rest.includes("--json")) {
      stdout.write(JSON.stringify({
        lang: config.language,
        archive: login ? "auto" : "manual",
        sessions,
        cloud: cloudList,
        cloudError: cloudCode ? explain(cloudCode) : null,
      }) + "\n");
      return 0;
    }
    const rows = sessions.filter((s) => s.used).map((s) => [t(`status_${s.status}`), s.name ?? s.sessionId, s.title ?? "", s.cwd ?? "", s.sessionId]);
    if (rows.length === 0) stdout.write(t("no_sessions"));
    else {
      const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
      stdout.write(rows.map((r) => r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd()).join("\n") + "\n");
    }
    if (cloudList.length > 0) {
      const state = { working: "cloud_working", waiting: "cloud_waiting", done: "cloud_done", failed: "cloud_failed_state" };
      stdout.write(`\n${t("cloud_title")}\n` + cloudList.map((c) =>
        `${t(/** @type {import("./i18n.mjs").MessageCode} */ (state[c.state]))}${c.needsAction ? ` (${t("cloud_needs_you")})` : ""}  ${c.title ?? ""}  ${c.id}\n`).join(""));
    }
    if (cloudCode) stderr.write(t("cloud_failed", { message: explain(cloudCode) }) + "\n");
    return 0;
  }

  if (command === "move" && rest[0] && !rest[0].startsWith("-")) {
    // With the Claude login, this archives it; without, the person archives it in the Claude app.
    // Either way it waits for its process to end before saying what to open.
    const timeoutMs = deps.moveTimeoutMs ?? 10 * 60_000;
    if (stderr.isTTY) stderr.write(login ? t("move_archiving") : t("move_hint", { minutes: Math.round(timeoutMs / 60_000) }));
    const alive = await processes([]);
    const listed = await listRemoteSessions(where);
    const result = await moveSession(rest[0], {
      list: async () => listed,
      isAlive: (pid) => alive.isAlive(pid),
      sleep: deps.sleep ?? sleep,
      timeoutMs,
      ...(login ? { archive } : {}),
    });
    // Archived: drop it from the cloud cache, or it would show there until the cache expires.
    if (login && (result.ok || result.reason === "not_stopped")) await forget(listed.find((s) => s.sessionId === rest[0])?.bridgeSessionId ?? null);
    const out = result.ok ? result : { ok: false, reason: result.reason, detail: explain(result.code, result.status) };
    stdout.write(JSON.stringify(out) + "\n");
    return result.ok ? 0 : 1;
  }

  if (command === "archive" && rest[0] && !rest[0].startsWith("-")) {
    // A live remote session of this computer (by its local id) or a session of the cloud list (by its
    // remote id): only ids the lists show are archived.
    /** @type {{ ok: true } | { ok: false, reason: string, detail: string }} */
    let result;
    if (!login) result = { ok: false, reason: "login_off", detail: t("login_off") };
    else {
      const local = (await listRemoteSessions(where)).find((s) => s.sessionId === rest[0]);
      const remoteId = local ? local.bridgeSessionId
        : isRemoteId(rest[0]) && (await inCloud()).sessions.some((c) => c.id === rest[0]) ? rest[0] : null;
      if (!remoteId) result = { ok: false, reason: local ? "no_remote_id" : "not_found", detail: t(local ? "no_remote_id" : "archive_not_found") };
      else {
        try {
          await archive(remoteId);
          await forget(remoteId);
          result = { ok: true };
        } catch (e) {
          const err = /** @type {{ code?: unknown, status?: unknown }} */ (e);
          const code = typeof err?.code === "string" && err.code.startsWith("api_") ? err.code : "api_unreachable";
          result = { ok: false, reason: "archive_failed", detail: explain(code, typeof err?.status === "number" ? err.status : undefined) };
        }
      }
    }
    stdout.write(JSON.stringify(result) + "\n");
    return result.ok ? 0 : 1;
  }

  if (command === "watch" && rest[0] && !rest[0].startsWith("-")) {
    const session = (await listRemoteSessions(where)).find((s) => s.sessionId === rest[0]);
    const path = await transcriptPath(rest[0], session?.cwd, { projectsDir: config.projectsDir });
    if (!path) {
      stderr.write(t("watch_no_transcript"));
      return 1;
    }
    // Process name and terminal title, so Herdr doesn't show it as "node".
    if (stdout.isTTY) {
      process.title = "remote-sessions";
      stdout.write(`\x1b]2;${t("watch_title", { name: session?.name ?? rest[0] })}\x07`);
    }
    await watchTranscript(path, { write: (s) => stdout.write(s), signal, color: Boolean(stdout.isTTY), t });
    return 0;
  }

  if (command === "doctor") {
    const count = (/** @type {string} */ dir, /** @type {RegExp} */ name) => readdir(dir).then((f) => f.filter((x) => name.test(x)).length, () => null);
    const sessionFiles = await count(config.sessionsDir, /^\d+\.json$/);
    const projectFolders = await count(config.projectsDir, /./);
    const configExists = await stat(config.configFile).then(() => true, () => false);
    // Only whether the login file is there: doctor never opens it.
    const loginExists = await stat(config.credentialsFile).then(() => true, () => false);
    const from = (/** @type {string} */ key) => t("doctor_from", { source: config.sources[key] ?? "default" });
    const files = (/** @type {number | null} */ n) => (n === null ? t("doctor_missing") : t("doctor_files", { count: n }));
    const lines = [
      [t("doctor_platform"), `${config.platform}${config.wsl ? " (WSL)" : ""}`],
      [t("doctor_config"), `${config.configFile} (${configExists ? t("doctor_found") : t("doctor_missing")})`],
      [t("doctor_claude_dir"), `${config.claudeDir} (${from("claudeDir")})`],
      [t("doctor_sessions"), `${config.sessionsDir} (${files(sessionFiles)})`],
      [t("doctor_transcripts"), `${config.projectsDir} (${files(projectFolders)})`],
      [t("doctor_language"), `${config.language} (${from("language")})`],
      [t("doctor_login"), login ? `${config.credentialsFile} (${loginExists ? t("doctor_found") : t("doctor_missing")})` : t("doctor_login_off")],
      ...(login ? [[t("doctor_cache"), config.cacheFile]] : []),
    ];
    const width = Math.max(...lines.map(([k]) => k.length));
    stdout.write(`${t("doctor_title")}\n` + lines.map(([k, v]) => `  ${k.padEnd(width)}  ${v}\n`).join(""));
    for (const p of config.problems) stdout.write(t("doctor_problem", { message: p }) + "\n");
    return 0;
  }

  stderr.write(t("usage"));
  return 2;
}
