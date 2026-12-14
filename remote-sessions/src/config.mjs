import { readFile as fsReadFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Where everything lives, resolved once per run. Each setting comes from, in order:
 * a `REMOTE_SESSIONS_*` environment variable, the config file, `CLAUDE_CONFIG_DIR` (Claude
 * folder only) and the platform default. Herdr runs the CLI without the login shell's
 * environment, so the config file is the place for settings the panel must see.
 *
 * @typedef {"en" | "es"} Language
 * @typedef {{
 *   platform: string,
 *   wsl: boolean,
 *   home: string,
 *   configFile: string,
 *   claudeDir: string,
 *   sessionsDir: string,
 *   projectsDir: string,
 *   credentialsFile: string,
 *   cacheFile: string,
 *   useClaudeLogin: boolean,
 *   procRoot: string | null,
 *   language: Language,
 *   sources: Record<string, string>,
 *   problems: string[],
 * }} Config
 */

export const LANGUAGES = /** @type {const} */ (["en", "es"]);

/** The keys the config file may have. */
const KEYS = ["claudeDir", "language", "useClaudeLogin"];

/** @param {string | undefined} v */
const nonEmpty = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** @param {string | null} locale @returns {string | null} */
function languageOf(locale) {
  if (!locale || /^(C|POSIX)([._@]|$)/i.test(locale)) return null;
  return locale.slice(0, 2).toLowerCase();
}

/** @param {string | null} code @returns {Language} */
const supported = (code) => (/** @type {readonly string[]} */ (LANGUAGES).includes(code ?? "") ? /** @type {Language} */ (code) : "en");

/** True when running inside WSL. */
export function detectWsl(env = process.env) {
  if (env.WSL_DISTRO_NAME) return true;
  try {
    return /microsoft/i.test(readFileSync("/proc/sys/kernel/osrelease", "utf8"));
  } catch {
    return false;
  }
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   platform?: string,
 *   home?: string,
 *   wsl?: boolean,
 *   readFile?: (path: string, encoding: "utf8") => Promise<string>,
 *   intlLocale?: string,
 *   lang?: string | null,
 * }} [options]
 * @returns {Promise<Config>}
 */
export async function loadConfig({
  env = process.env,
  platform = process.platform,
  home = homedir(),
  wsl,
  readFile = fsReadFile,
  intlLocale = Intl.DateTimeFormat().resolvedOptions().locale,
  lang = null,
} = {}) {
  const windows = platform === "win32";
  const p = windows ? path.win32 : path.posix;
  const isWsl = wsl ?? (platform === "linux" && detectWsl(env));
  /** @type {Record<string, string>} */
  const sources = {};
  /** @type {string[]} */
  const problems = [];

  const configFile = nonEmpty(env.REMOTE_SESSIONS_CONFIG)
    ?? (windows
      ? p.join(nonEmpty(env.APPDATA) ?? p.join(home, "AppData", "Roaming"), "remote-sessions", "config.json")
      : p.join(nonEmpty(env.XDG_CONFIG_HOME) ?? p.join(home, ".config"), "remote-sessions", "config.json"));

  /** @type {Record<string, unknown>} */
  let file = {};
  try {
    const parsed = JSON.parse(await readFile(configFile, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) file = parsed;
    else problems.push(`${configFile}: expected a JSON object`);
  } catch (e) {
    if (/** @type {{ code?: string }} */ (e)?.code !== "ENOENT") problems.push(`${configFile}: ${/** @type {Error} */ (e).message}`);
  }

  for (const key of Object.keys(file)) {
    if (!KEYS.includes(key)) problems.push(`${configFile}: "${key}" isn't a setting (${KEYS.join(", ")}); ignored`);
  }

  /**
   * The value of `key` in the config file, if it passes `ok`; otherwise a problem is noted.
   * @template T
   * @param {string} key
   * @param {(v: unknown) => boolean} ok
   * @param {string} expected
   * @returns {T | null}
   */
  const fromFile = (key, ok, expected) => {
    if (!(key in file)) return null;
    if (ok(file[key])) return /** @type {T} */ (file[key]);
    problems.push(`${configFile}: "${key}" should be ${expected}; ignored`);
    return null;
  };
  /** @param {unknown} v */
  const isPath = (v) => typeof v === "string" && v.trim() !== "";

  /**
   * First non-null candidate, remembering where it came from.
   * @template T
   * @param {string} key
   * @param {[string, T | null][]} candidates
   * @param {T} fallback
   * @returns {T}
   */
  const pick = (key, candidates, fallback) => {
    for (const [source, value] of candidates) {
      if (value !== null && value !== undefined) {
        sources[key] = source;
        return value;
      }
    }
    sources[key] = "default";
    return fallback;
  };

  const claudeDir = pick("claudeDir", [
    ["REMOTE_SESSIONS_CLAUDE_DIR", nonEmpty(env.REMOTE_SESSIONS_CLAUDE_DIR)],
    ["config file", fromFile("claudeDir", isPath, "a folder path")],
    ["CLAUDE_CONFIG_DIR", nonEmpty(env.CLAUDE_CONFIG_DIR)],
  ], p.join(home, ".claude"));

  const fileLanguage = fromFile("language", (v) => typeof v === "string" && /** @type {readonly string[]} */ (LANGUAGES).includes(v), `one of ${LANGUAGES.join(", ")}`);
  const localeVar = [env.LC_ALL, env.LC_MESSAGES, env.LANG].map((v) => languageOf(nonEmpty(v))).find(Boolean) ?? null;
  const language = supported(pick("language", [
    ["--lang", languageOf(nonEmpty(lang ?? undefined))],
    ["REMOTE_SESSIONS_LANG", languageOf(nonEmpty(env.REMOTE_SESSIONS_LANG))],
    ["config file", /** @type {string | null} */ (fileLanguage)],
    ["system locale", localeVar ?? languageOf(nonEmpty(intlLocale))],
  ], "en"));

  // Claude Code's saved claude.ai login, read only by api.mjs, for Move and the cloud list. Linux, WSL
  // and Windows keep it in this file; macOS keeps it in the Keychain (and isn't supported here).
  const useClaudeLogin = pick("useClaudeLogin", [
    ["REMOTE_SESSIONS_USE_CLAUDE_LOGIN", /^(0|false|no|off)$/i.test(env.REMOTE_SESSIONS_USE_CLAUDE_LOGIN ?? "") ? false : /^(1|true|yes|on)$/i.test(env.REMOTE_SESSIONS_USE_CLAUDE_LOGIN ?? "") ? true : null],
    ["config file", fromFile("useClaudeLogin", (v) => typeof v === "boolean", "true or false")],
  ], true);
  const cacheFile = windows
    ? p.join(nonEmpty(env.LOCALAPPDATA) ?? p.join(home, "AppData", "Local"), "remote-sessions", "cloud.json")
    : p.join(nonEmpty(env.XDG_CACHE_HOME) ?? p.join(home, ".cache"), "remote-sessions", "cloud.json");

  return {
    platform,
    wsl: isWsl,
    home,
    configFile,
    claudeDir,
    sessionsDir: p.join(claudeDir, "sessions"),
    projectsDir: p.join(claudeDir, "projects"),
    credentialsFile: p.join(claudeDir, ".credentials.json"),
    cacheFile,
    useClaudeLogin,
    procRoot: windows ? null : nonEmpty(env.REMOTE_SESSIONS_PROC_ROOT) ?? "/proc",
    language,
    sources,
    problems,
  };
}
