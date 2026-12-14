import { setTimeout as sleep } from "node:timers/promises";
import { parseEvents, readLines, tailEvents } from "./activity.mjs";
import { translator } from "./i18n.mjs";

const C = { bold: "\x1b[1m", dim: "\x1b[2m", blue: "\x1b[34m", yellow: "\x1b[33m", off: "\x1b[0m" };

/**
 * One event, as terminal text.
 * @param {import("./activity.mjs").TranscriptEvent} event
 * @param {{ color?: boolean }} [options]
 */
export function formatEvent(event, { color = true } = {}) {
  /** @param {string} code @param {string} s */
  const paint = (code, s) => (color ? `${code}${s}${C.off}` : s);
  if (event.kind === "prompt") return `\n${paint(C.bold, `› ${event.full}`)}\n`;
  if (event.kind === "text") return `\n${event.full}\n`;
  if (event.kind === "tool") return `${paint(C.blue, "●")} ${paint(C.dim, event.text)}`;
  return null;
}

/**
 * Shows the end of the conversation and keeps printing what's new. Only reads the file.
 * Ends when `signal` aborts.
 * @param {string} path
 * @param {{
 *   write: (s: string) => unknown,
 *   signal?: AbortSignal,
 *   pollMs?: number,
 *   history?: number,
 *   color?: boolean,
 *   t?: import("./activity.mjs").Translate,
 * }} options
 */
export async function watchTranscript(path, { write, signal, pollMs = 500, history = 30, color = true, t = translator("en") }) {
  /** @param {import("./activity.mjs").TranscriptEvent[]} events */
  const print = (events) => {
    for (const e of events) {
      const out = formatEvent(e, { color });
      if (out !== null) write(out + "\n");
    }
  };
  const first = await tailEvents(path, { minEvents: history, t });
  print(first.events.filter((e) => e.kind !== "last-prompt").slice(-history));
  let offset = first.offset;
  while (!signal?.aborted) {
    await sleep(pollMs, undefined, { signal }).catch(() => {});
    if (signal?.aborted) break;
    const next = await readLines(path, offset);
    offset = next.offset;
    print(parseEvents(next.lines, t));
  }
}
