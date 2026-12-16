import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";

/**
 * What the session list needs to know about running processes, on any platform.
 * @typedef {{
 *   parentOf: (pid: number) => Promise<number | null>,
 *   argvOf: (pid: number) => Promise<string[] | null>,
 *   isAlive: (pid: number) => Promise<boolean>,
 *   startOf: (pid: number) => Promise<string | null>,
 * }} Processes
 * `startOf` is when the process started, written the way Claude Code writes `procStart` in its bridge
 * pointers, so a reused pid can be told apart; null when unknown.
 */

/** @param {string} path */
const read = (path) => readFile(path, "utf8").catch(() => null);

/**
 * Linux and WSL: reads `/proc` (or a fixture folder laid out the same way).
 * @param {string} procRoot
 * @returns {Processes}
 */
export function procfs(procRoot) {
  return {
    async parentOf(pid) {
      // /proc/<pid>/stat is "pid (comm) state ppid ...". comm may hold spaces and parentheses,
      // so the parent is read after the last ")".
      const stat = await read(`${procRoot}/${pid}/stat`);
      if (stat === null) return null;
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[1]);
      return Number.isInteger(ppid) ? ppid : null;
    },
    async argvOf(pid) {
      const cmdline = await read(`${procRoot}/${pid}/cmdline`);
      return cmdline === null ? null : cmdline.split("\0").filter(Boolean);
    },
    async isAlive(pid) {
      return (await read(`${procRoot}/${pid}/stat`)) !== null;
    },
    async startOf(pid) {
      // Field 22 of /proc/<pid>/stat: start time in clock ticks since boot (the 20th after the ")").
      const stat = await read(`${procRoot}/${pid}/stat`);
      const start = stat?.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19];
      return start && /^\d+$/.test(start) ? start : null;
    },
  };
}

/**
 * Splits a Windows command line into arguments: spaces separate, double quotes group, and a
 * backslash escapes a quote. Good enough to find `remote-control` and `--name <value>`.
 * @param {string} commandLine
 * @returns {string[]}
 */
export function splitCommandLine(commandLine) {
  /** @type {string[]} */
  const out = [];
  let current = "";
  let quoted = false;
  let started = false;
  for (let i = 0; i < commandLine.length; i++) {
    const c = commandLine[i];
    if (c === "\\" && commandLine[i + 1] === '"') {
      current += '"';
      started = true;
      i++;
    } else if (c === '"') {
      quoted = !quoted;
      started = true;
    } else if (/\s/.test(c) && !quoted) {
      if (started) out.push(current);
      current = "";
      started = false;
    } else {
      current += c;
      started = true;
    }
  }
  if (started) out.push(current);
  return out;
}

/**
 * Output of `Get-CimInstance Win32_Process | ConvertTo-Json`: a list, or one object when there
 * is a single process. Anything unreadable gives an empty table.
 * @param {string} stdout
 * @returns {Map<number, { ppid: number, commandLine: string | null }>}
 */
export function parseCim(stdout) {
  /** @type {Map<number, { ppid: number, commandLine: string | null }>} */
  const table = new Map();
  let data;
  try {
    data = JSON.parse(stdout.replace(/^﻿/, "").trim() || "[]");
  } catch {
    return table;
  }
  for (const row of Array.isArray(data) ? data : [data]) {
    if (!row || !Number.isInteger(row.ProcessId) || !Number.isInteger(row.ParentProcessId)) continue;
    table.set(row.ProcessId, { ppid: row.ParentProcessId, commandLine: typeof row.CommandLine === "string" ? row.CommandLine : null });
  }
  return table;
}

/**
 * Runs a PowerShell script and returns what it printed.
 * @param {string} script
 * @returns {Promise<string>}
 */
export function powershell(script) {
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/**
 * Windows: one CIM query for `pids` and their parents (filtered, so it stays fast).
 * Liveness is asked fresh each time with signal 0.
 * @param {number[]} pids
 * @param {{ run?: (script: string) => Promise<string>, kill?: (pid: number, signal: number) => unknown }} [options]
 * @returns {Promise<Processes>}
 */
export async function windowsProcesses(pids, { run = powershell, kill = process.kill.bind(process) } = {}) {
  const wanted = [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))];
  /** @type {Map<number, { ppid: number, commandLine: string | null }>} */
  let table = new Map();
  if (wanted.length > 0) {
    const filter = (/** @type {string} */ list) => `(${list} | ForEach-Object { "ProcessId=$_" }) -join ' OR '`;
    const script = [
      `$ids = @(${wanted.join(",")})`,
      `$own = @(Get-CimInstance Win32_Process -Filter (${filter("$ids")}))`,
      "$parents = @($own | ForEach-Object { $_.ParentProcessId } | Sort-Object -Unique)",
      `$up = if ($parents.Count -gt 0) { @(Get-CimInstance Win32_Process -Filter (${filter("$parents")})) } else { @() }`,
      "@($own + $up) | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress",
    ].join("; ");
    try {
      table = parseCim(await run(script));
    } catch {
      // No PowerShell or no answer: no process is known, so no session is listed.
    }
  }
  return {
    async parentOf(pid) {
      return table.get(pid)?.ppid ?? null;
    },
    async argvOf(pid) {
      const row = table.get(pid);
      return row ? splitCommandLine(row.commandLine ?? "") : null;
    },
    async isAlive(pid) {
      try {
        kill(pid, 0);
        return true;
      } catch (e) {
        return /** @type {{ code?: string }} */ (e)?.code === "EPERM";
      }
    },
    async startOf() {
      // What Claude Code writes as `procStart` on Windows hasn't been seen: unknown.
      return null;
    },
  };
}

/**
 * The right process reader for this platform.
 * @param {{ platform: string, procRoot: string | null }} config
 * @returns {(pids: number[]) => Promise<Processes>}
 */
export function processReader({ platform, procRoot }) {
  if (platform === "win32") return (pids) => windowsProcesses(pids);
  const p = procfs(procRoot ?? "/proc");
  return async () => p;
}
