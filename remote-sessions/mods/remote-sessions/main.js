// Remote sessions: Claude Code sessions started through `claude remote-control` (from the Claude app on
// a phone, the desktop or the web), listed in Herdr so you can watch them or move them into a tab.
// This file is only the view. The `remote-sessions` CLI does the work; this file never touches the
// Claude login or the network (only the CLI's api.mjs does, while its useClaudeLogin is on):
//   remote-sessions list --json [--fresh] -> { lang, archive: "auto" | "manual", sessions, cloud, cloudError }
//   remote-sessions move <sessionId>      -> archives the session (or, "manual", waits until it's archived
//                                            in the Claude app), waits for it to stop, then
//                                            { ok, cwd, argv } | { ok: false, reason, detail }
//   remote-sessions archive <id>          -> { ok } | { ok: false, reason, detail }
//   remote-sessions watch <sessionId>     -> the conversation live, read-only (runs in a tab)
// Move opens `claude --resume` only after the remote process has ended: resuming while it lives would
// split the conversation, and killing it isn't enough (the server revives it); archiving stops it.
//
// Props (all optional, set in the layout block or with tab.new):
//   lang: "en" | "es"   language of the panel; by default the CLI's (system locale or its config)
//   cli: string          full path of the launcher, if it isn't in ~/.local/bin
//   machine: string      the `hc machine ls` machine whose sessions to show; null for this computer
//   docked: true         drawn as a sidebar section, without its own background

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, spaces, panes, run, theme, notify, checking, window, props, layout, settings, home } from "herdr";

/**
 * @typedef {"en" | "es"} Language
 * @typedef {Record<string, any>} Theme
 * @typedef {import("gpui-kit").Context} Context
 * @typedef {{ sessionId: string, bridgeSessionId: string | null, pid: number, cwd: string | null, name: string | null,
 *   status: "idle" | "busy" | "unknown", updatedAt: number | null, server: string | null, title: string | null, used: boolean }} Session
 * @typedef {{ id: string, title: string | null, state: "working" | "waiting" | "done" | "failed", needsAction: string,
 *   url: string, kind: string, connected: boolean, updatedAt: number | null }} CloudSession
 * @typedef {{ ok?: boolean, reason?: string, detail?: string, cwd?: string, argv?: string[] }} CliResult
 */

const STRINGS = {
  en: {
    header: "Remote sessions",
    loading: "Loading…",
    none: "No remote sessions.",
    stale: "Not updated",
    unreadable: "Couldn't read the sessions",
    reload: "Reload",
    working: "working",
    idle: "idle",
    watch: "Watch",
    watchTab: "Watch · {name}",
    watchTip: "Opens a tab with the conversation live, read-only. Doesn't stop or move the session.",
    move: "Move to Herdr",
    moveTip: "Archive it in the Claude app and it opens here, same conversation. In the app you go on from the new entry.",
    busyMoveTip: "It's working: archiving it in the Claude app stops the current turn.",
    waiting: "Archive this session in the Claude app. It opens here as soon as it stops.",
    cancel: "Cancel",
    notArchived: "The session wasn't archived in time.",
    notFound: "The session is no longer among the live remote sessions.",
    moveFailed: "Couldn't move the session.",
    moveAuto: "Move to Herdr",
    moveAutoBusy: "Stop and move",
    moveAutoTip: "Archives the session and opens it here, same conversation. In the app you go on from the new entry.",
    busyMoveAutoTip: "It's working: archiving it stops the current turn.",
    archiving: "Archiving…",
    archive: "Archive",
    archiveConfirm: "Archive?",
    archiveBusyConfirm: "Stop and archive?",
    archiveTip: "Archives it without opening it here: it becomes read-only. Click again to confirm.",
    archiveFailed: "Couldn't archive the session.",
    notStopped: "The session was archived, but it didn't stop.",
    cloud: "In the cloud",
    cloudWorking: "working",
    cloudWaiting: "waiting",
    cloudDone: "done",
    cloudFailed: "failed",
    needsYou: "needs you",
    otherComputer: "another computer",
    untitled: "Untitled",
    open: "Open",
    openTip: "Opens it on claude.ai in the browser.",
    cloudArchiveTip: "Archives it: it becomes read-only and leaves this list. Click again to confirm.",
    now: "now",
    minutes: "{n} min ago",
    hours: "{n} h ago",
    days: "{n} d ago",
  },
  es: {
    header: "Remotas",
    loading: "Cargando…",
    none: "No hay sesiones remotas.",
    stale: "Sin actualizar",
    unreadable: "No se pudo leer las sesiones",
    reload: "Recargar",
    working: "trabajando",
    idle: "parada",
    watch: "Ver",
    watchTab: "Ver · {name}",
    watchTip: "Abre una pestaña con la conversación en vivo, solo lectura. No corta ni mueve la sesión.",
    move: "Mover a Herdr",
    moveTip: "Archivala en la app de Claude y se abre acá, la misma conversación. En la app seguís por la entrada nueva.",
    busyMoveTip: "Está trabajando: archivarla en la app de Claude corta el turno en curso.",
    waiting: "Archivá esta sesión en la app de Claude. Se abre acá apenas se detenga.",
    cancel: "Cancelar",
    notArchived: "La sesión no se archivó a tiempo.",
    notFound: "La sesión ya no está entre las remotas vivas.",
    moveFailed: "No se pudo mover la sesión.",
    moveAuto: "Mover a Herdr",
    moveAutoBusy: "Cortar y mover",
    moveAutoTip: "Archiva la sesión y la abre acá, la misma conversación. En la app seguís por la entrada nueva.",
    busyMoveAutoTip: "Está trabajando: archivarla corta el turno en curso.",
    archiving: "Archivando…",
    archive: "Archivar",
    archiveConfirm: "¿Archivar?",
    archiveBusyConfirm: "¿Cortar y archivar?",
    archiveTip: "La archiva sin abrirla acá: queda de solo lectura. Pide confirmar con un segundo clic.",
    archiveFailed: "No se pudo archivar la sesión.",
    notStopped: "La sesión se archivó, pero no se detuvo.",
    cloud: "En la nube",
    cloudWorking: "trabajando",
    cloudWaiting: "espera",
    cloudDone: "terminada",
    cloudFailed: "falló",
    needsYou: "te necesita",
    otherComputer: "otra computadora",
    untitled: "Sin título",
    open: "Abrir",
    openTip: "La abre en claude.ai, en el navegador.",
    cloudArchiveTip: "La archiva: queda de solo lectura y sale de esta lista. Pide confirmar con un segundo clic.",
    now: "ahora",
    minutes: "hace {n} min",
    hours: "hace {n} h",
    days: "hace {n} d",
  },
};

/** @typedef {keyof typeof STRINGS.en} Key */

/**
 * @param {Language} lang
 * @param {Key} key
 * @param {Record<string, string | number>} [vars]
 */
const say = (lang, key, vars = {}) =>
  (STRINGS[lang]?.[key] ?? STRINGS.en[key]).replace(/\{(\w+)\}/g, (/** @type {string} */ whole, /** @type {string} */ name) => (name in vars ? String(vars[name]) : whole));

/** @param {unknown} v @returns {Language | null} */
const language = (v) => (v === "en" || v === "es" ? v : null);

const REFRESH_MS = 5000;
// The CLI waits up to 10 minutes for the session to be archived in the app; this is a little longer.
const MOVE_TIMEOUT_MS = 11 * 60_000;
// With the Claude login the CLI archives it itself: an API call and a few seconds for the process.
const ARCHIVE_TIMEOUT_MS = 60_000;
const MOD = "remote-sessions";

/** The machine whose sessions to show: null is this computer (with Herdr's `wsl` setting, the distro). */
const machine = () => /** @type {string | null} */ (props()?.machine ?? null);

/** Herdr on Windows without WSL runs the CLI through cmd.exe; everywhere else through sh. */
const windowsNative = () => window()?.platform === "windows" && !settings()?.wsl && !machine();

/**
 * The command that runs the CLI with `args`. Herdr runs programs without the interactive shell's PATH,
 * so the launcher is called by its full path.
 * @param {string[]} args
 * @returns {string[]}
 */
function cliArgv(args) {
  const custom = typeof props()?.cli === "string" && props().cli ? props().cli : null;
  if (windowsNative()) return ["cmd.exe", "/d", "/c", custom ?? `${home()}\\.local\\bin\\${MOD}.cmd`, ...args];
  return ["sh", "-c", custom ? 'exec "$0" "$@"' : `exec "$HOME/.local/bin/${MOD}" "$@"`, custom ?? MOD, ...args];
}

/**
 * @param {string[]} args
 * @param {number} timeout
 */
const cli = (args, timeout) => {
  const [command, ...rest] = cliArgv(args);
  const on = machine();
  return exec(command, rest, on ? { on, timeout } : { timeout });
};

/**
 * @param {any} node
 * @param {string} id
 * @returns {any}
 */
const findNode = (node, id) => {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
};
// Docked in the sidebar: folded to a rail (narrower than 160 px), only the status dots show.
const railed = () => {
  const px = findNode(layout(), "sidebar")?.size?.px;
  return typeof px === "number" && px < 160;
};

/**
 * @param {Language} lang
 * @param {number | null} ms
 */
function ago(lang, ms) {
  if (!ms) return "";
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 1) return say(lang, "now");
  if (min < 60) return say(lang, "minutes", { n: min });
  const h = Math.round(min / 60);
  return h < 24 ? say(lang, "hours", { n: h }) : say(lang, "days", { n: Math.round(h / 24) });
}

/** @param {string | null} cwd */
function shortFolder(cwd) {
  if (!cwd) return "";
  return cwd.split(/[\\/]/).filter(Boolean).slice(-2).join("/");
}

/** Only claude.ai addresses are ever handed to the browser. @param {unknown} url */
const claudeUrl = (url) => typeof url === "string" && /^https:\/\/claude\.ai\/[\w\-./?=&%]*$/.test(url);

/** @param {unknown} e */
const message = (e) => String(/** @type {{ message?: unknown }} */ (e)?.message ?? e);

export default class RemoteSessions extends View {
  /**
   * @param {unknown} _props
   * @param {Context} cx
   */
  init(_props, cx) {
    this.docked = Boolean(props()?.docked);
    this.keys = cx.focus_handle(); // so Escape closes the open row
    /** @type {Session[]} */
    this.sessions = [];
    /** @type {string | null} the last refresh failed: what was last known keeps showing */
    this.error = null;
    /** @type {Language} */
    this.lang = language(props()?.lang) ?? "en";
    this.loaded = false;
    this.everLoaded = false; // at least one good read
    /** @type {string | null} the open row */
    this.armed = null;
    /** @type {Set<string>} sessions waiting to be archived in the Claude app, to open them here */
    this.waiting = new Set();
    /** @type {"auto" | "manual"} whether the CLI archives (with the Claude login) or the person does */
    this.archiveMode = "manual";
    /** @type {CloudSession[]} the account's sessions that don't run here */
    this.cloud = [];
    /** @type {string | null} why the cloud list couldn't be refreshed */
    this.cloudError = null;
    /** @type {string | null} the session (local or cloud id) being archived or moved by the CLI */
    this.busy = null;
    /** @type {string | null} the row whose Archive waits for the second click */
    this.confirming = null;
    this.loading = false;
    this.refreshedAt = 0;
    if (checking()) return;
    cx.timer.every(1000, (/** @type {Context} */ cx) => {
      if (window()?.visible === false || this.loading) return;
      if (Date.now() - this.refreshedAt >= REFRESH_MS) this.refresh(cx);
    });
    this.refresh(cx);
  }

  /** Arguments every CLI call carries: the language, when the layout sets it. */
  langArgs() {
    const lang = language(props()?.lang);
    return lang ? ["--lang", lang] : [];
  }

  /** @param {Key} key @param {Record<string, string | number>} [vars] */
  t(key, vars) {
    return say(this.lang, key, vars);
  }

  /**
   * @param {Context} cx
   * @param {boolean} [fresh] skip the CLI's cloud cache (the reload button)
   */
  refresh(cx, fresh = false) {
    this.loading = true;
    this.refreshedAt = Date.now();
    cx.spawn(async (/** @type {Context} */ cx) => {
      try {
        const r = await cli(["list", "--json", ...(fresh ? ["--fresh"] : []), ...this.langArgs()], 15000);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `${MOD} list exited with ${r.code}`);
        const data = JSON.parse(r.stdout);
        // The session each server keeps ready that nobody has used isn't shown.
        this.sessions = (data.sessions ?? []).filter((/** @type {Session} */ s) => s.used !== false);
        this.lang = language(props()?.lang) ?? language(data.lang) ?? "en";
        this.archiveMode = data.archive === "auto" ? "auto" : "manual";
        this.cloud = Array.isArray(data.cloud) ? data.cloud : [];
        this.cloudError = typeof data.cloudError === "string" ? data.cloudError : null;
        this.error = null;
        this.everLoaded = true;
      } catch (e) {
        this.error = message(e);
      }
      this.loaded = true;
      this.loading = false;
      this.refreshedAt = Date.now();
      if (this.armed && !this.sessions.some((s) => s.sessionId === this.armed) && !this.cloud.some((c) => c.id === this.armed)) this.closeRow();
      cx.notify();
    });
  }

  /**
   * Opens a program in the space for that folder, or in a new one if there is none.
   * @param {string | null} cwd
   * @param {string[]} argv
   */
  openIn(cwd, argv) {
    const space = spaces().find((p) => (p.machine ?? null) === machine() && p.folder === cwd);
    if (space) run("tab.new", { space: space.id, folder: cwd, argv });
    else run("space.new", { folder: cwd, argv, ...(machine() ? { machine: machine() } : {}) });
  }

  /**
   * A read-only tab with the conversation live. Doesn't touch the session. If one is already open for
   * that session, goes there instead.
   * @param {Session} session
   */
  watch(session) {
    const name = this.t("watchTab", { name: session.name ?? session.sessionId.slice(0, 8) });
    const open = spaces().flatMap((p) => p.tabs ?? []).find((tab) => tab.name === name);
    if (open) return run("tab.select", { id: open.id });
    const argv = cliArgv(["watch", session.sessionId, ...this.langArgs()]);
    const space = spaces().find((p) => (p.machine ?? null) === machine() && p.folder === session.cwd);
    if (space) run("tab.new", { name, space: space.id, folder: session.cwd, argv });
    else run("tab.new", { name, folder: session.cwd, argv });
  }

  /**
   * Move. "auto": the CLI archives the session with the Claude login, waits for its process to end
   * and answers what to open. "manual": the person archives it in the Claude app and the CLI waits;
   * Cancel only stops waiting here, and a late answer is ignored.
   * @param {Session} session
   * @param {Context} cx
   */
  move(session, cx) {
    const id = session.sessionId;
    const auto = this.archiveMode === "auto";
    if (auto) this.busy = id;
    else this.waiting.add(id);
    this.closeRow();
    cx.notify();
    cx.spawn(async (/** @type {Context} */ cx) => {
      /** @type {CliResult} */
      let res;
      try {
        res = JSON.parse((await cli(["move", id, ...this.langArgs()], auto ? ARCHIVE_TIMEOUT_MS : MOVE_TIMEOUT_MS)).stdout);
      } catch (e) {
        res = { ok: false, detail: message(e) };
      }
      if (auto) this.busy = null;
      else if (!this.waiting.delete(id)) return; // cancelled meanwhile
      if (res.ok && res.argv) this.openIn(res.cwd ?? null, res.argv);
      else {
        /** @type {Record<string, Key>} */
        const titles = { still_running: "notArchived", not_found: "notFound", archive_failed: "archiveFailed", not_stopped: "notStopped" };
        notify({ title: this.t(titles[res.reason ?? ""] ?? "moveFailed"), body: res.detail ?? "", level: "error" });
      }
      this.refresh(cx, true);
    });
  }

  /**
   * Archives a session without opening it: a live one of this computer (by its local id) or one of
   * the cloud list (by its remote id). Asked for with a second click.
   * @param {string} id
   * @param {Context} cx
   */
  archive(id, cx) {
    this.busy = id;
    this.closeRow();
    cx.notify();
    cx.spawn(async (/** @type {Context} */ cx) => {
      /** @type {CliResult} */
      let res;
      try {
        res = JSON.parse((await cli(["archive", id, ...this.langArgs()], ARCHIVE_TIMEOUT_MS)).stdout);
      } catch (e) {
        res = { ok: false, detail: message(e) };
      }
      this.busy = null;
      if (!res.ok) notify({ title: this.t("archiveFailed"), body: res.detail ?? "", level: "error" });
      this.refresh(cx, true);
    });
  }

  /**
   * Opens a cloud session on claude.ai, in the system's browser.
   * @param {CloudSession} c
   * @param {Context} cx
   */
  openCloud(c, cx) {
    if (claudeUrl(c.url)) cx.open_url(c.url);
  }

  closeRow() {
    this.armed = null;
    this.confirming = null;
  }

  /**
   * @param {string} id
   * @param {Context} cx
   */
  cancel(id, cx) {
    this.waiting.delete(id);
    cx.notify();
  }

  /**
   * Closes the open row and gives the keyboard back to the terminal.
   * @param {Context} cx
   * @param {boolean} [giveBackKeys]
   */
  disarm(cx, giveBackKeys = false) {
    if (!this.armed) return;
    this.closeRow();
    cx.notify();
    if (giveBackKeys) {
      const pane = panes().find((p) => p.focused)?.pane;
      if (pane) run("pane.focus", { pane });
    }
  }

  /**
   * @param {string} id
   * @param {Context} cx
   */
  arm(id, cx) {
    if (this.waiting.has(id) || this.busy) return;
    this.closeRow();
    this.armed = id;
    this.keys.focus();
    cx.notify();
  }

  /**
   * Working: the spinning ring, as in Agents. Otherwise a dot.
   * @param {boolean} working
   * @param {Theme[string]} dot a theme color
   * @param {Theme} t
   */
  mark(working, dot, t) {
    const slot = h_flex().mt(3).w(14).h(14).flex_none().items_center().justify_center();
    return working
      ? slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working ?? t.ansi3 ?? t.foreground).spin(900))
      : slot.child(div().size(7).rounded_full().bg(dot));
  }

  /**
   * @param {string} id
   * @param {string} label
   * @param {boolean} primary
   * @param {(e: unknown, cx: Context) => void} onClick
   * @param {Theme} t
   */
  button(id, label, primary, onClick, t) {
    return h_flex().id(id).h(26).px(10).items_center().rounded(6).text_size(12).cursor_pointer()
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.muted)
      .when(!primary, (/** @type {any} */ e) => e.border(1).border_color(t.border))
      .hover((/** @type {any} */ el) => el.opacity(0.88)).on_click(onClick).child(label);
  }

  /**
   * A row opens on mouse down (on release, the list had already moved as the previous row closed,
   * and the click got lost) and closes on a press outside it, if it's still the open one.
   * @param {Session} s
   * @param {Theme} t
   */
  row(s, t) {
    const id = s.sessionId;
    const busy = s.status === "busy";
    const armed = this.armed === id;
    const waiting = this.waiting.has(id);
    const archiving = this.busy === id;
    const state = busy ? this.t("working") : s.status === "idle" ? this.t("idle") : "?";
    // A session nobody has used has the server's name as its title: it adds nothing.
    const title = s.title && s.title !== s.server ? s.title : null;
    const local = s.name ?? id;
    const head = h_flex().gap(8).items_start()
      .child(v_flex().flex_1().min_w(0)
        // The title first (what people recognize); the local name goes to the small line.
        .child(div().truncate().text_color(t.foreground).child(title ?? local))
        .child(div().truncate().text_size(11).text_color(t.dim)
          .child([title ? local : null, shortFolder(s.cwd), state, ago(this.lang, s.updatedAt)].filter(Boolean).join(" · "))))
      .child(this.mark(busy, s.status === "idle" ? t.ansi2 ?? t.muted : t.dim, t));

    const el = v_flex().id(`row-${id}`).px(8).py(6).gap(8).rounded(6)
      .when(armed || waiting || archiving, (/** @type {any} */ e) => e.bg(t.raised))
      .when(armed, (/** @type {any} */ e) => e.on_mouse_down_out((/** @type {unknown} */ _e, /** @type {Context} */ cx) => { if (this.armed === id) this.disarm(cx); }))
      .when(!armed && !waiting && !archiving, (/** @type {any} */ e) => e.cursor_pointer().hover((/** @type {any} */ h) => h.bg(t.raised)).on_mouse_down("left", (/** @type {unknown} */ _e, /** @type {Context} */ cx) => this.arm(id, cx)))
      .child(head);
    if (archiving) return el.child(div().text_size(12).text_color(t.muted).child(this.t("archiving")));
    if (waiting) {
      return el.child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(12).text_color(t.muted).child(this.t("waiting")))
        .child(this.button(`cancel-${id}`, this.t("cancel"), false, (_e, cx) => this.cancel(id, cx), t)));
    }
    if (!armed) return el;
    const auto = this.archiveMode === "auto";
    const move = auto
      ? this.button(`move-${id}`, this.t(busy ? "moveAutoBusy" : "moveAuto"), true, (_e, cx) => this.move(s, cx), t)
        .tooltip(busy ? `${this.t("moveAutoTip")} ${this.t("busyMoveAutoTip")}` : this.t("moveAutoTip"))
      : this.button(`move-${id}`, this.t("move"), true, (_e, cx) => this.move(s, cx), t)
        .tooltip(busy ? `${this.t("moveTip")} ${this.t("busyMoveTip")}` : this.t("moveTip"));
    return el.child(h_flex().gap(8)
      .child(this.button(`watch-${id}`, this.t("watch"), false, () => this.watch(s), t).tooltip(this.t("watchTip")))
      .when(auto, (/** @type {any} */ e) => e.child(this.archiveButton(id, busy, this.t("archiveTip"), t)))
      .child(div().flex_1())
      .child(move));
  }

  /**
   * Archive, asked twice: the first click turns it into the confirmation, in red.
   * @param {string} id
   * @param {boolean} working
   * @param {string} tip
   * @param {Theme} t
   */
  archiveButton(id, working, tip, t) {
    if (this.confirming === id) {
      return h_flex().id(`archive-yes-${id}`).h(26).px(10).items_center().rounded(6).text_size(12).cursor_pointer()
        .bg(t.ansi1 ?? t.solid).text_color(t.background ?? t.solid_foreground).hover((/** @type {any} */ el) => el.opacity(0.88))
        .on_click((/** @type {unknown} */ _e, /** @type {Context} */ cx) => this.archive(id, cx))
        .child(this.t(working ? "archiveBusyConfirm" : "archiveConfirm"));
    }
    return this.button(`archive-${id}`, this.t("archive"), false, (_e, cx) => { this.confirming = id; cx.notify(); }, t).tooltip(tip);
  }

  /**
   * A row of the cloud list: title, state, and when open, Archive and Open.
   * @param {CloudSession} c
   * @param {Theme} t
   */
  cloudRow(c, t) {
    const armed = this.armed === c.id;
    const archiving = this.busy === c.id;
    const working = c.state === "working";
    /** @type {Record<string, Key>} */
    const states = { working: "cloudWorking", waiting: "cloudWaiting", done: "cloudDone", failed: "cloudFailed" };
    const dot = c.state === "failed" ? t.ansi1 ?? t.dim : c.state === "waiting" ? t.blocked ?? t.ansi3 ?? t.dim : t.ansi2 ?? t.muted;
    const head = h_flex().gap(8).items_start()
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_color(t.foreground).child(c.title ?? this.t("untitled")))
        .child(h_flex().gap(6).min_w(0).text_size(11)
          .when(Boolean(c.needsAction), (/** @type {any} */ e) => e.child(div().flex_none().text_color(t.blocked ?? t.ansi3 ?? t.foreground).child(this.t("needsYou"))))
          .child(div().truncate().text_color(t.dim)
            .child([c.kind === "bridge" ? this.t("otherComputer") : null, this.t(states[c.state] ?? "cloudDone"), ago(this.lang, c.updatedAt)].filter(Boolean).join(" · ")))))
      .child(this.mark(working, dot, t));
    const el = v_flex().id(`cloud-${c.id}`).px(8).py(6).gap(8).rounded(6)
      .when(Boolean(c.needsAction), (/** @type {any} */ e) => e.tooltip(c.needsAction))
      .when(armed || archiving, (/** @type {any} */ e) => e.bg(t.raised))
      .when(armed, (/** @type {any} */ e) => e.on_mouse_down_out((/** @type {unknown} */ _e, /** @type {Context} */ cx) => { if (this.armed === c.id) this.disarm(cx); }))
      .when(!armed && !archiving, (/** @type {any} */ e) => e.cursor_pointer().hover((/** @type {any} */ h) => h.bg(t.raised)).on_mouse_down("left", (/** @type {unknown} */ _e, /** @type {Context} */ cx) => this.arm(c.id, cx)))
      .child(head);
    if (archiving) return el.child(div().text_size(12).text_color(t.muted).child(this.t("archiving")));
    if (!armed) return el;
    return el.child(h_flex().gap(8)
      .child(this.archiveButton(c.id, working, this.t("cloudArchiveTip"), t))
      .child(div().flex_1())
      .when(claudeUrl(c.url), (/** @type {any} */ e) => e.child(this.button(`open-${c.id}`, this.t("open"), true, (_e, cx) => this.openCloud(c, cx), t).tooltip(this.t("openTip")))));
  }

  /** @param {any} el */
  keyboard(el) {
    return el.track_focus(this.keys).on_key_down((/** @type {any} */ e, /** @type {Context} */ cx) => {
      if (e.key === "escape" && this.armed) {
        this.disarm(cx, true);
        cx.stop_propagation();
      }
    });
  }

  /** @param {Theme} t */
  rail(t) {
    const dots = this.sessions.map((s) => {
      const busy = s.status === "busy";
      const title = s.title && s.title !== s.server ? s.title : null;
      return h_flex().id(`rail-${s.sessionId}`).h(24).flex_none().items_center().justify_center()
        .tooltip(`${[s.name ?? s.sessionId, title].filter(Boolean).join(" · ")} · ${this.t(busy ? "working" : "idle")}`)
        .child(div().w(8).h(8).rounded(4).bg(busy ? t.ansi3 ?? t.foreground : t.ansi2 ?? t.muted));
    });
    return this.keyboard(v_flex().id(MOD).size_full().min_h(0)).pt(6).overflow_y_scrollbar().children(dots);
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    if (this.docked && railed()) return this.rail(t);
    // If a refresh fails, what was last known keeps showing, with a small notice on top.
    const failed = this.error
      ? [div().px(8).text_size(11.5).text_color(this.everLoaded ? t.dim : t.ansi1 ?? t.foreground)
          .child(`${this.t(this.everLoaded ? "stale" : "unreadable")}: ${this.error}`)]
      : [];
    const body = !this.loaded
      ? [div().px(8).text_size(12).text_color(t.dim).child(this.t("loading"))]
      : this.error && !this.everLoaded
        ? failed
        : this.sessions.length === 0
          ? [...failed, div().px(8).text_size(12).text_color(t.dim).child(this.t("none"))]
          : [...failed, ...this.sessions.map((s) => this.row(s, t))];
    // "In the cloud": below the remote sessions, in the same list, with the same kind of header.
    if (this.loaded && (this.cloud.length > 0 || this.cloudError)) {
      body.push(h_flex().h(26).mt(6).px(8).gap(6).items_center().text_size(11.5).font_medium().text_color(t.dim)
        .child(this.t("cloud"))
        .when(this.cloud.length > 0, (/** @type {any} */ el) => el.child(div().opacity(0.8).child(String(this.cloud.length)))));
      if (this.cloudError) body.push(div().px(8).text_size(11.5).text_color(t.dim).child(`${this.t("stale")}: ${this.cloudError}`));
      body.push(...this.cloud.map((c) => this.cloudRow(c, t)));
    }
    const reload = h_flex().id(`${MOD}-reload`).size(22).flex_none().items_center().justify_center().rounded(6)
      .text_size(13).text_color(this.loading ? t.foreground : t.dim).cursor_pointer().tooltip(this.t("reload"))
      .hover((/** @type {any} */ el) => el.bg(t.raised).text_color(t.foreground))
      .on_mouse_down("left", (/** @type {unknown} */ _e, /** @type {Context} */ cx) => cx.stop_propagation())
      .on_click((/** @type {unknown} */ _e, /** @type {Context} */ cx) => { if (!this.loading) { this.refresh(cx, true); cx.notify(); } })
      .child("↻");
    if (this.docked) {
      // The same header as the sidebar's Spaces and Agents.
      return this.keyboard(v_flex().id(MOD).size_full().min_h(0)).text_size(13)
        .child(h_flex().h(30).flex_none().mx(8).mt(6).px(8).gap(6).items_center()
          .text_size(11.5).font_medium().text_color(t.dim).child(this.t("header"))
          .when(this.sessions.length > 0, (/** @type {any} */ el) => el.child(div().opacity(0.8).child(String(this.sessions.length))))
          .child(div().flex_1())
          .child(reload))
        .child(v_flex().flex_1().min_h(0).px(8).gap(2).overflow_y_scrollbar().children(body));
    }
    return this.keyboard(v_flex().id(MOD).size_full().min_h(0)).bg(t.surface).p(6).gap(4).text_size(13)
      .child(h_flex().px(8).py(4).justify_between().items_center()
        .child(div().text_size(11).font_semibold().text_color(t.dim).child(this.t("header").toUpperCase()))
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(11).text_color(t.dim).child(this.sessions.length ? String(this.sessions.length) : ""))
          .child(reload)))
      .child(v_flex().flex_1().min_h(0).gap(2).overflow_y_scrollbar().children(body));
  }
}
