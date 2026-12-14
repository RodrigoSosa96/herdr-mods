import { open, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { translator } from "./i18n.mjs";

// Reads the conversation file Claude Code writes for each session
// (<claude folder>/projects/<folder>/<sessionId>.jsonl). It is an internal format: everything here
// tolerates broken lines and missing fields by showing less, never by throwing. Read-only.

/**
 * @typedef {{ kind: "prompt" | "text" | "tool" | "last-prompt", text: string, full: string, tool?: string }} TranscriptEvent
 * @typedef {ReturnType<typeof translator>} Translate
 */

/** @param {unknown} text */
const oneLine = (text, max = 160) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
};

/**
 * What a tool is doing, in a few words.
 * @param {string} name
 * @param {any} [input]
 * @param {Translate} [t]
 */
export function describeTool(name, input = {}, t = translator("en")) {
  const i = input && typeof input === "object" ? input : {};
  /** @param {unknown} p */
  const file = (p) => (typeof p === "string" && p ? basename(p) : t("a_file"));
  switch (name) {
    case "Bash": return oneLine(i.description || t("tool_running", { command: i.command ?? t("a_command") }));
    case "Edit": case "MultiEdit": case "NotebookEdit": return t("tool_editing", { file: file(i.file_path ?? i.notebook_path) });
    case "Write": return t("tool_writing", { file: file(i.file_path) });
    case "Read": return t("tool_reading", { file: file(i.file_path) });
    case "Grep": case "Glob": return oneLine(t("tool_searching", { pattern: i.pattern ?? "" }));
    case "Agent": case "Task": return oneLine(t("tool_subagent", { description: i.description ?? "" }));
    case "WebSearch": case "web_search": return oneLine(t("tool_web_search", { query: i.query ?? "" }));
    case "WebFetch": case "web_fetch": return oneLine(t("tool_reading", { file: i.url ?? t("a_page") }));
    case "Skill": return oneLine(t("tool_skill", { name: i.skill ?? "" }));
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name ?? "");
      return mcp ? `${mcp[2]} (${mcp[1]})` : String(name ?? t("a_tool"));
    }
  }
}

/**
 * Turns lines of the file into readable events: `text` is one line, `full` the whole text.
 * @param {string[]} lines
 * @param {Translate} [t]
 * @returns {TranscriptEvent[]}
 */
export function parseEvents(lines, t = translator("en")) {
  /** @type {TranscriptEvent[]} */
  const events = [];
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== "object" || entry.isSidechain || entry.isMeta || entry.isCompactSummary) continue;
    const content = entry.message?.content;
    if (entry.type === "user") {
      const full = typeof content === "string"
        ? content
        : Array.isArray(content) && content.every((c) => c?.type === "text") ? content.map((c) => c.text ?? "").join("\n") : null;
      if (full && full.trim() && !full.trimStart().startsWith("<")) events.push({ kind: "prompt", text: oneLine(full), full: full.trim() });
    } else if (entry.type === "assistant" && Array.isArray(content)) {
      for (const c of content) {
        if (c?.type === "text" && typeof c.text === "string" && c.text.trim()) {
          events.push({ kind: "text", text: oneLine(c.text), full: c.text.trim() });
        } else if (c?.type === "tool_use" || c?.type === "server_tool_use") {
          const text = describeTool(c.name, c.input, t);
          events.push({ kind: "tool", text, full: text, tool: String(c.name ?? "") });
        }
      }
    } else if (entry.type === "last-prompt" && typeof entry.lastPrompt === "string" && entry.lastPrompt.trim()) {
      events.push({ kind: "last-prompt", text: oneLine(entry.lastPrompt), full: entry.lastPrompt.trim() });
    }
  }
  return events;
}

/**
 * Path of a session's conversation file, or null if there is none.
 * @param {string} sessionId
 * @param {string | null | undefined} cwd
 * @param {{ projectsDir: string }} where
 * @returns {Promise<string | null>}
 */
export async function transcriptPath(sessionId, cwd, { projectsDir }) {
  if (typeof sessionId !== "string" || !/^[A-Za-z0-9-]+$/.test(sessionId)) return null;
  const name = `${sessionId}.jsonl`;
  const exists = async (/** @type {string} */ p) => stat(p).then((s) => s.isFile(), () => false);
  if (typeof cwd === "string" && cwd) {
    const guess = join(projectsDir, cwd.replace(/[^A-Za-z0-9]/g, "-"), name);
    if (await exists(guess)) return guess;
  }
  /** @type {string[]} */
  let dirs = [];
  try {
    dirs = await readdir(projectsDir);
  } catch {
    return null;
  }
  for (const dir of dirs) {
    const candidate = join(projectsDir, dir, name);
    if (await exists(candidate)) return candidate;
  }
  return null;
}

/**
 * Reads from `from` to the end: the complete lines and where to continue.
 * @param {string} path
 * @param {number} from
 * @returns {Promise<{ lines: string[], offset: number }>}
 */
export async function readLines(path, from) {
  let handle;
  try {
    handle = await open(path, "r");
    const { size } = await handle.stat();
    const start = Math.min(Math.max(0, from), size);
    if (size === start) return { lines: [], offset: start };
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const end = buffer.lastIndexOf(10); // the last line may be half written
    if (end < 0) return { lines: [], offset: start };
    return { lines: buffer.subarray(0, end).toString("utf8").split("\n"), offset: start + end + 1 };
  } catch {
    return { lines: [], offset: from };
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * Events at the end of the file and where to continue. Reads the last `tailBytes`; if that holds fewer
 * than `minEvents` things to show (after a compaction the end is hundreds of KB of internal data), it
 * doubles what it reads until it has them, reaches the start, or reaches `maxBytes`.
 * @param {string} path
 * @param {{ tailBytes?: number, minEvents?: number, maxBytes?: number, t?: Translate }} [options]
 * @returns {Promise<{ events: TranscriptEvent[], offset: number }>}
 */
export async function tailEvents(path, { tailBytes = 256 * 1024, minEvents = 0, maxBytes = 8 * 1024 * 1024, t = translator("en") } = {}) {
  for (let bytes = tailBytes; ; bytes *= 2) {
    const size = await stat(path).then((s) => s.size, () => 0);
    const from = Math.max(0, size - bytes);
    const { lines, offset } = await readLines(path, from);
    if (from > 0) lines.shift(); // the first line was cut
    const events = parseEvents(lines, t);
    const shown = events.filter((e) => e.kind !== "last-prompt").length;
    if (shown >= minEvents || from === 0 || bytes * 2 > maxBytes) return { events, offset };
  }
}

/**
 * The title Claude Code generated for the conversation: the last `{"type":"ai-title","aiTitle":…}`
 * line of its transcript. It writes one again and again, so the end of the file almost always has
 * it; if not, the start does. Reads at most `tailBytes` from each end. Null when there is none.
 * @param {string | null} path
 * @param {{ tailBytes?: number }} [options]
 * @returns {Promise<string | null>}
 */
export async function transcriptTitle(path, { tailBytes = 256 * 1024 } = {}) {
  if (!path) return null;
  /** @param {string[]} lines */
  const lastTitle = (lines) => {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"ai-title"')) continue;
      try {
        const entry = JSON.parse(lines[i]);
        if (entry?.type === "ai-title" && typeof entry.aiTitle === "string" && entry.aiTitle.trim()) return oneLine(entry.aiTitle);
      } catch {}
    }
    return null;
  };
  const size = await stat(path).then((s) => s.size, () => 0);
  const from = Math.max(0, size - tailBytes);
  const end = await readLines(path, from);
  if (from > 0) end.lines.shift(); // the first line was cut
  const found = lastTitle(end.lines);
  if (found || from === 0) return found;
  let handle;
  try {
    handle = await open(path, "r");
    const buffer = Buffer.alloc(Math.min(tailBytes, from));
    await handle.read(buffer, 0, buffer.length, 0);
    const lines = buffer.toString("utf8").split("\n");
    lines.pop(); // the last line was cut
    return lastTitle(lines);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}
