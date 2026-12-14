import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.mjs";

/** A config file reader that serves `files` (path -> text) and fails like fs for anything else. */
const files = (map = {}) => async (path) => {
  if (path in map) return map[path];
  throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
};

test("Linux defaults: ~/.claude, XDG config, /proc", async () => {
  const c = await loadConfig({ env: {}, platform: "linux", home: "/home/u", readFile: files(), wsl: false });
  assert.equal(c.claudeDir, "/home/u/.claude");
  assert.equal(c.sessionsDir, "/home/u/.claude/sessions");
  assert.equal(c.projectsDir, "/home/u/.claude/projects");
  assert.equal(c.configFile, "/home/u/.config/remote-sessions/config.json");
  assert.equal(c.procRoot, "/proc");
  assert.equal(c.platform, "linux");
  assert.equal(c.wsl, false);
  assert.deepEqual(c.problems, []);
  assert.equal(c.sources.claudeDir, "default");
});

test("Windows defaults: %USERPROFILE%\\.claude and %APPDATA%", async () => {
  const env = { APPDATA: "C:\\Users\\u\\AppData\\Roaming" };
  const c = await loadConfig({ env, platform: "win32", home: "C:\\Users\\u", readFile: files(), wsl: false });
  assert.equal(c.claudeDir, "C:\\Users\\u\\.claude");
  assert.equal(c.sessionsDir, "C:\\Users\\u\\.claude\\sessions");
  assert.equal(c.configFile, "C:\\Users\\u\\AppData\\Roaming\\remote-sessions\\config.json");
  assert.equal(c.procRoot, null);
});

test("WSL is Linux, with the Claude folder inside WSL", async () => {
  const c = await loadConfig({ env: {}, platform: "linux", home: "/home/u", readFile: files(), wsl: true });
  assert.equal(c.wsl, true);
  assert.equal(c.claudeDir, "/home/u/.claude");
});

test("CLAUDE_CONFIG_DIR moves the Claude folder, like it does for Claude Code", async () => {
  const c = await loadConfig({ env: { CLAUDE_CONFIG_DIR: "/srv/claude" }, platform: "linux", home: "/home/u", readFile: files(), wsl: false });
  assert.equal(c.claudeDir, "/srv/claude");
  assert.equal(c.sessionsDir, "/srv/claude/sessions");
  assert.equal(c.sources.claudeDir, "CLAUDE_CONFIG_DIR");
});

test("the config file beats CLAUDE_CONFIG_DIR; REMOTE_SESSIONS_* beats the config file", async () => {
  const configFile = "/home/u/.config/remote-sessions/config.json";
  const read = files({ [configFile]: JSON.stringify({ claudeDir: "/a/claude", language: "es" }) });
  const fromFile = await loadConfig({ env: { CLAUDE_CONFIG_DIR: "/srv/claude" }, platform: "linux", home: "/home/u", readFile: read, wsl: false });
  assert.equal(fromFile.claudeDir, "/a/claude");
  assert.equal(fromFile.language, "es");
  assert.equal(fromFile.sources.claudeDir, "config file");

  const env = { REMOTE_SESSIONS_CLAUDE_DIR: "/b/claude", REMOTE_SESSIONS_LANG: "en" };
  const fromEnv = await loadConfig({ env, platform: "linux", home: "/home/u", readFile: read, wsl: false });
  assert.equal(fromEnv.claudeDir, "/b/claude");
  assert.equal(fromEnv.language, "en");
  assert.equal(fromEnv.sources.claudeDir, "REMOTE_SESSIONS_CLAUDE_DIR");
});

test("REMOTE_SESSIONS_CONFIG points at another config file", async () => {
  const read = files({ "/etc/rs.json": JSON.stringify({ language: "es" }) });
  const c = await loadConfig({ env: { REMOTE_SESSIONS_CONFIG: "/etc/rs.json" }, platform: "linux", home: "/home/u", readFile: read, wsl: false });
  assert.equal(c.configFile, "/etc/rs.json");
  assert.equal(c.language, "es");
});

test("a broken or odd config file is reported, never thrown, and ignored key by key", async () => {
  const configFile = "/home/u/.config/remote-sessions/config.json";
  const broken = await loadConfig({ env: {}, platform: "linux", home: "/home/u", readFile: files({ [configFile]: "{ nope" }), wsl: false });
  assert.equal(broken.claudeDir, "/home/u/.claude");
  assert.equal(broken.problems.length, 1);
  assert.match(broken.problems[0], /config\.json/);

  const odd = await loadConfig({
    env: {}, platform: "linux", home: "/home/u", wsl: false, intlLocale: "en-US",
    readFile: files({ [configFile]: JSON.stringify({ claudeDir: 3, language: "fr", colour: "blue" }) }),
  });
  assert.equal(odd.claudeDir, "/home/u/.claude");
  assert.equal(odd.language, "en");
  assert.equal(odd.problems.length, 3); // unknown keys are reported too
});

test("language: --lang beats everything, then the system locale, then English", async () => {
  const base = { platform: "linux", home: "/home/u", readFile: files(), wsl: false };
  assert.equal((await loadConfig({ ...base, env: { LANG: "es_AR.UTF-8" } })).language, "es");
  assert.equal((await loadConfig({ ...base, env: { LANG: "es_AR.UTF-8", LC_ALL: "C.UTF-8" }, intlLocale: "es-ES" })).language, "es");
  assert.equal((await loadConfig({ ...base, env: { LC_MESSAGES: "de_DE" }, intlLocale: "es-ES" })).language, "en");
  assert.equal((await loadConfig({ ...base, env: { LANG: "C.UTF-8" }, intlLocale: "es-MX" })).language, "es");
  assert.equal((await loadConfig({ ...base, env: { LANG: "es_AR.UTF-8" }, lang: "en" })).language, "en");
  assert.equal((await loadConfig({ ...base, env: {}, intlLocale: "en-US" })).language, "en");
});

test("REMOTE_SESSIONS_PROC_ROOT replaces /proc (for tests)", async () => {
  const c = await loadConfig({ env: { REMOTE_SESSIONS_PROC_ROOT: "/tmp/proc" }, platform: "linux", home: "/home/u", readFile: files(), wsl: false });
  assert.equal(c.procRoot, "/tmp/proc");
});

test("the Claude login file and the cloud cache follow the Claude folder and the platform; the login can be turned off", async () => {
  const linux = await loadConfig({ env: { XDG_CACHE_HOME: "/tmp/c" }, platform: "linux", home: "/home/u", readFile: files(), wsl: false });
  assert.equal(linux.credentialsFile, "/home/u/.claude/.credentials.json");
  assert.equal(linux.cacheFile, "/tmp/c/remote-sessions/cloud.json");
  assert.equal(linux.useClaudeLogin, true);
  const moved = await loadConfig({ env: { CLAUDE_CONFIG_DIR: "/data/claude" }, platform: "linux", home: "/home/u", readFile: files(), wsl: false });
  assert.equal(moved.credentialsFile, "/data/claude/.credentials.json");
  assert.equal(moved.cacheFile, "/home/u/.cache/remote-sessions/cloud.json");
  const win = await loadConfig({ env: { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, platform: "win32", home: "C:\\Users\\u", readFile: files(), wsl: false });
  assert.equal(win.credentialsFile, "C:\\Users\\u\\.claude\\.credentials.json");
  assert.equal(win.cacheFile, "C:\\Users\\u\\AppData\\Local\\remote-sessions\\cloud.json");
  const off = await loadConfig({ env: {}, platform: "linux", home: "/home/u", readFile: files({ "/home/u/.config/remote-sessions/config.json": '{"useClaudeLogin": false}' }), wsl: false });
  assert.deepEqual([off.useClaudeLogin, off.sources.useClaudeLogin, off.problems], [false, "config file", []]);
  const envOff = await loadConfig({ env: { REMOTE_SESSIONS_USE_CLAUDE_LOGIN: "0" }, platform: "linux", home: "/home/u", readFile: files(), wsl: false });
  assert.equal(envOff.useClaudeLogin, false);
  const odd = await loadConfig({ env: {}, platform: "linux", home: "/home/u", readFile: files({ "/home/u/.config/remote-sessions/config.json": '{"useClaudeLogin": "no"}' }), wsl: false });
  assert.equal(odd.useClaudeLogin, true);
  assert.match(odd.problems.join(), /useClaudeLogin/);
});
