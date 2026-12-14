import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// Where the Claude login and the network may appear. src/api.mjs is the only module that reads
// Claude Code's access token and calls the sessions API; config.mjs only says where the file is.
// Everything else (the rest of the CLI, bin/ and the mod) stays local: no tokens, no network.
const ROOT = new URL("..", import.meta.url).pathname;
const API = "src/api.mjs";
const NETWORK_AND_TOKEN = [
  /oauth/i, /access_?token/i, /bearer/i, /api\.anthropic\.com/i,
  /\bfetch\s*\(/, /node:(https?|net|tls|dns|dgram)\b/, /XMLHttpRequest|WebSocket/,
];
const CREDENTIALS_FILE = /credentials\.json/i;
const ALLOWED_CREDENTIALS_FILE = new Set([API, "src/config.mjs"]);

async function sources(dir) {
  const out = [];
  for (const entry of await readdir(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(path)));
    else if (/\.(m?js|json)$|^remote-sessions$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

const all = async () => [...(await sources("src")), ...(await sources("bin")), ...(await sources("mods"))];

test("only src/api.mjs reads the Claude login or goes to the network", async () => {
  const files = await all();
  assert.ok(files.length > 10);
  assert.ok(files.includes(API));
  for (const file of files) {
    if (file === API) continue;
    const text = await readFile(join(ROOT, file), "utf8");
    for (const pattern of NETWORK_AND_TOKEN) assert.doesNotMatch(text, pattern, `${file} matches ${pattern}`);
    if (!ALLOWED_CREDENTIALS_FILE.has(file)) assert.doesNotMatch(text, CREDENTIALS_FILE, `${file} names the credentials file`);
  }
});

test("the mod never touches the login: no credentials, tokens or network at all", async () => {
  for (const file of await sources("mods")) {
    const text = await readFile(join(ROOT, file), "utf8");
    for (const pattern of [/credential/i, /\btoken\b/i, ...NETWORK_AND_TOKEN]) assert.doesNotMatch(text, pattern, `${file} matches ${pattern}`);
  }
});

test("src/api.mjs reads the login and writes nothing: no files, no logs, no refresh token", async () => {
  const text = await readFile(join(ROOT, API), "utf8");
  for (const pattern of [/writeFile|appendFile|createWriteStream/, /console\./, /process\.(stdout|stderr)/, /refreshToken/]) {
    assert.doesNotMatch(text, pattern, `${API} matches ${pattern}`);
  }
  // Every URL it builds starts at the one base, so the token only ever goes to api.anthropic.com.
  const urls = [...text.matchAll(/`([^`]*\/v1\/[^`]*)`/g)].map((m) => m[1]);
  assert.ok(urls.length >= 2);
  for (const url of urls) assert.match(url, /^\$\{BASE_URL\}\/v1\/sessions/);
});
