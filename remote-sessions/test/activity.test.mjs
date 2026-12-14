import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeTool, parseEvents, transcriptPath, readLines, tailEvents, transcriptTitle } from "../src/activity.mjs";
import { translator } from "../src/i18n.mjs";
import { watchTranscript, formatEvent } from "../src/watch.mjs";

const j = JSON.stringify;
const user = (content, extra = {}) => j({ type: "user", message: { role: "user", content }, ...extra });
const asst = (...content) => j({ type: "assistant", message: { role: "assistant", content } });
const text = (t) => ({ type: "text", text: t });
const tool = (name, input) => ({ type: "tool_use", name, input });

async function transcript(lines) {
  const dir = await mkdtemp(join(tmpdir(), "rs-act-"));
  const path = join(dir, "s.jsonl");
  await writeFile(path, lines.map((l) => l + "\n").join(""));
  return path;
}

test("describeTool sums up each tool in a few words, in the chosen language", () => {
  assert.equal(describeTool("Bash", { command: "npm test", description: "Run the tests" }), "Run the tests");
  assert.equal(describeTool("Bash", { command: "npm test" }), "Running npm test");
  assert.equal(describeTool("Edit", { file_path: "/w/src/cli.mjs" }), "Editing cli.mjs");
  assert.equal(describeTool("Read", { file_path: "/w/a.md" }), "Reading a.md");
  assert.equal(describeTool("mcp__tracker__get_task", {}), "get_task (tracker)");
  assert.equal(describeTool("Odd"), "Odd");
  assert.equal(describeTool("Edit", null), "Editing a file");
  assert.equal(describeTool("Bash", { command: "npm test" }, translator("es")), "Ejecutando npm test");
  assert.equal(describeTool("Edit", null, translator("es")), "Editando un archivo");
});

test("parseEvents keeps prompts, texts and tools, and skips the rest", () => {
  const events = parseEvents([
    user("add the\n title"),
    asst({ type: "thinking", thinking: "..." }, text("Let me\nlook"), tool("Read", { file_path: "/w/x.js" })),
    user([{ type: "tool_result", content: "output" }]),
    user([text("context")], { isMeta: true }),
    user("<system-reminder>noise</system-reminder>"),
    j({ type: "assistant", isSidechain: true, message: { content: [text("subagent")] } }),
    "{broken",
    j({ type: "attachment" }),
    j(null),
  ]);
  assert.deepEqual(events.map((e) => [e.kind, e.text]), [
    ["prompt", "add the title"],
    ["text", "Let me look"],
    ["tool", "Reading x.js"],
  ]);
  assert.equal(events[1].full, "Let me\nlook");
});

test("transcriptPath finds the file by folder or by searching, and refuses odd ids", async () => {
  const projectsDir = await mkdtemp(join(tmpdir(), "rs-proj-"));
  await mkdir(join(projectsDir, "-w-my-repo"));
  await mkdir(join(projectsDir, "-other"));
  await writeFile(join(projectsDir, "-w-my-repo", "abc-1.jsonl"), "");
  await writeFile(join(projectsDir, "-other", "def-2.jsonl"), "");
  assert.equal(await transcriptPath("abc-1", "/w/my_repo", { projectsDir }), join(projectsDir, "-w-my-repo", "abc-1.jsonl"));
  assert.equal(await transcriptPath("def-2", "/w/my_repo", { projectsDir }), join(projectsDir, "-other", "def-2.jsonl"));
  assert.equal(await transcriptPath("nothing", "/w", { projectsDir }), null);
  assert.equal(await transcriptPath("../abc-1", "/w", { projectsDir }), null);
  assert.equal(await transcriptPath("abc-1", "/w", { projectsDir: "/does/not/exist" }), null);
});

test("readLines never returns a half-written line", async () => {
  const path = await transcript(["one"]);
  await appendFile(path, "two half");
  const a = await readLines(path, 0);
  assert.deepEqual(a.lines, ["one"]);
  await appendFile(path, " done\n");
  assert.deepEqual((await readLines(path, a.offset)).lines, ["two half done"]);
});

test("watch prints the end of the conversation and then what's new", async () => {
  const path = await transcript([user("hello"), asst(text("hi there"))]);
  const out = [];
  const stop = new AbortController();
  const done = watchTranscript(path, { write: (s) => out.push(s), signal: stop.signal, pollMs: 10, color: false });
  await new Promise((r) => setTimeout(r, 40));
  await appendFile(path, asst(tool("Bash", { command: "npm test" })) + "\n");
  await new Promise((r) => setTimeout(r, 60));
  stop.abort();
  await done;
  const all = out.join("");
  assert.match(all, /› hello/);
  assert.match(all, /hi there/);
  assert.match(all, /● Running npm test/);
  assert.equal(all.match(/hi there/g).length, 1);
});

test("formatEvent shows the whole text of answers", () => {
  assert.equal(formatEvent({ kind: "text", text: "a b", full: "a\nb" }, { color: false }), "\na\nb\n");
  assert.equal(formatEvent({ kind: "last-prompt", text: "x", full: "x" }), null);
});

test("watch looks further back when the end of the file only has internal data", async () => {
  // After a compaction Claude Code writes hundreds of KB of attachments: nothing to show.
  const filler = j({ type: "attachment", attachment: { type: "skill_listing", content: "x".repeat(60 * 1024) } });
  const path = await transcript([
    user("old request"),
    asst(text("old answer")),
    ...Array.from({ length: 8 }, () => filler),
    asst(tool("Bash", { command: "npm test" })),
  ]);
  const out = [];
  const stop = new AbortController();
  const done = watchTranscript(path, { write: (s) => out.push(s), signal: stop.signal, pollMs: 10, color: false });
  await new Promise((r) => setTimeout(r, 60));
  stop.abort();
  await done;
  const all = out.join("");
  assert.match(all, /› old request/);
  assert.match(all, /old answer/);
  assert.equal(all.match(/Running npm test/g).length, 1);
});

test("tailEvents stops looking back at the byte limit", async () => {
  const filler = j({ type: "attachment", attachment: { type: "skill_listing", content: "x".repeat(60 * 1024) } });
  const path = await transcript([user("far back"), ...Array.from({ length: 12 }, () => filler)]);
  const { events, offset } = await tailEvents(path, { tailBytes: 64 * 1024, minEvents: 5, maxBytes: 256 * 1024 });
  assert.deepEqual(events, []);
  assert.ok(offset > 12 * 60 * 1024);
});

test("parseEvents skips a compaction summary", () => {
  const events = parseEvents([
    user("This session is being continued from a previous conversation…", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    user("go on"),
  ]);
  assert.deepEqual(events.map((e) => e.text), ["go on"]);
});

test("transcriptTitle takes the last title Claude Code generated, and tolerates its absence", async () => {
  const title = (t) => j({ type: "ai-title", aiTitle: t, sessionId: "s" });
  const path = await transcript([user("hello"), title("First idea"), asst(text("hi")), title("Release checklist"), "{broken"]);
  assert.equal(await transcriptTitle(path), "Release checklist");
  assert.equal(await transcriptTitle(await transcript([user("hello")])), null);
  assert.equal(await transcriptTitle(await transcript([j({ type: "ai-title", aiTitle: "   " })])), null);
  assert.equal(await transcriptTitle("/does/not/exist.jsonl"), null);
  assert.equal(await transcriptTitle(null), null);
});

test("transcriptTitle reads only the end of a big file, then its start", async () => {
  const filler = Array.from({ length: 300 }, (_, i) => asst(text("filler ".repeat(40) + i)));
  const early = await transcript([j({ type: "ai-title", aiTitle: "Early title" }), ...filler]);
  assert.equal(await transcriptTitle(early, { tailBytes: 4096 }), "Early title");
  const late = await transcript([j({ type: "ai-title", aiTitle: "Early title" }), ...filler, j({ type: "ai-title", aiTitle: "Late title" })]);
  assert.equal(await transcriptTitle(late, { tailBytes: 4096 }), "Late title");
});
