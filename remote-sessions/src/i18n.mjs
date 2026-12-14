/**
 * Every message the CLI prints, in English and Spanish. Modules report failures as codes and only
 * the CLI turns them into text, in the chosen language. To add a language: copy the `en` block,
 * translate it and add the code to LANGUAGES in config.mjs.
 *
 * @typedef {import("./config.mjs").Language} Language
 * @typedef {Record<string, string | number>} Vars
 */

export const STRINGS = {
  en: {
    usage:
      "Usage:\n" +
      "  remote-sessions list [--json] [--fresh]   Remote Control sessions running on this computer,\n" +
      "                                            and the account's sessions in the cloud\n" +
      "  remote-sessions watch <sessionId>         follow the conversation live, read-only (Ctrl+C to stop)\n" +
      "  remote-sessions move <sessionId>          archive the session, wait until it stops, then say\n" +
      "                                            what to open (JSON)\n" +
      "  remote-sessions archive <id>              archive a session from the list without opening it (JSON)\n" +
      "  remote-sessions doctor                    where it looks for things, and what it found\n" +
      "Options: --lang en|es\n",
    no_sessions: "No Remote Control sessions in use.\n",
    move_hint: "Archive this session in the Claude app; it opens here once it stops (waiting up to {minutes} min)…\n",
    watch_title: "Watch · {name}",
    status_idle: "idle",
    status_busy: "working",
    status_unknown: "?",
    watch_no_transcript: "Couldn't find that session's conversation on this computer.\n",
    not_found: "the session is no longer among the live remote sessions",
    still_running: "it's still running: archive it in the Claude app first",
    move_archiving: "Archiving the session and waiting for it to stop…\n",
    no_remote_id: "the session has no remote id in the registry, so it can't be archived from here",
    not_stopped: "it was archived, but its process didn't stop",
    archive_not_found: "that session is no longer in the list",
    login_off: "using the Claude login is turned off (useClaudeLogin): archive it in the Claude app",
    api_no_login: "there's no saved Claude Code login: run `claude` and sign in",
    api_login_expired: "Claude Code's login has expired: open `claude` once to renew it",
    api_unreachable: "couldn't reach the sessions API",
    api_status: "the sessions API answered {status}",
    api_bad_answer: "the sessions API answered in an unexpected shape",
    api_bad_id: "that isn't a remote session id",
    cloud_title: "In the cloud:",
    cloud_failed: "In the cloud: {message}",
    cloud_working: "working",
    cloud_waiting: "waiting",
    cloud_done: "done",
    cloud_failed_state: "failed",
    cloud_needs_you: "needs you",
    doctor_login: "Claude login",
    doctor_login_off: "not used (useClaudeLogin is off)",
    doctor_cache: "Cloud list cache",
    tool_running: "Running {command}",
    tool_editing: "Editing {file}",
    tool_writing: "Writing {file}",
    tool_reading: "Reading {file}",
    tool_searching: "Searching {pattern}",
    tool_subagent: "Subagent: {description}",
    tool_web_search: "Searching the web: {query}",
    tool_skill: "Skill {name}",
    a_command: "a command",
    a_file: "a file",
    a_page: "a page",
    a_tool: "tool",
    doctor_title: "remote-sessions doctor",
    doctor_platform: "Platform",
    doctor_config: "Config file",
    doctor_claude_dir: "Claude folder",
    doctor_sessions: "Session registry",
    doctor_transcripts: "Conversations",
    doctor_language: "Language",
    doctor_found: "found",
    doctor_missing: "not found",
    doctor_files: "{count} files",
    doctor_from: "from {source}",
    doctor_problem: "Problem: {message}",
  },
  es: {
    usage:
      "Uso:\n" +
      "  remote-sessions list [--json] [--fresh]   sesiones de Remote Control que corren en esta computadora,\n" +
      "                                            y las de la cuenta en la nube\n" +
      "  remote-sessions watch <sessionId>         muestra la conversación en vivo, solo lectura (Ctrl+C para salir)\n" +
      "  remote-sessions move <sessionId>          archiva la sesión, espera a que se detenga y dice\n" +
      "                                            qué abrir (JSON)\n" +
      "  remote-sessions archive <id>              archiva una sesión de la lista sin abrirla (JSON)\n" +
      "  remote-sessions doctor                    dónde busca cada cosa y qué encontró\n" +
      "Opciones: --lang en|es\n",
    no_sessions: "No hay sesiones de Remote Control en uso.\n",
    move_hint: "Archivá esta sesión en la app de Claude; se abre acá cuando se detenga (espero hasta {minutes} min)…\n",
    watch_title: "Ver · {name}",
    status_idle: "parada",
    status_busy: "trabajando",
    status_unknown: "?",
    watch_no_transcript: "No encontré la conversación de esa sesión en esta computadora.\n",
    not_found: "la sesión ya no está entre las remotas vivas",
    still_running: "sigue corriendo: archivala primero en la app de Claude",
    move_archiving: "Archivando la sesión y esperando a que se detenga…\n",
    no_remote_id: "la sesión no tiene identificador remoto en el registro, así que no se puede archivar desde acá",
    not_stopped: "se archivó, pero su proceso no se detuvo",
    archive_not_found: "esa sesión ya no está en la lista",
    login_off: "el uso del login de Claude está apagado (useClaudeLogin): archivala en la app de Claude",
    api_no_login: "no hay un login de Claude Code guardado: corré `claude` e iniciá sesión",
    api_login_expired: "el login de Claude Code venció: abrí `claude` una vez para renovarlo",
    api_unreachable: "no se pudo conectar con la API de sesiones",
    api_status: "la API de sesiones respondió {status}",
    api_bad_answer: "la API de sesiones respondió con un formato inesperado",
    api_bad_id: "ese no es un identificador de sesión remota",
    cloud_title: "En la nube:",
    cloud_failed: "En la nube: {message}",
    cloud_working: "trabajando",
    cloud_waiting: "espera",
    cloud_done: "terminada",
    cloud_failed_state: "falló",
    cloud_needs_you: "te necesita",
    doctor_login: "Login de Claude",
    doctor_login_off: "no se usa (useClaudeLogin está apagado)",
    doctor_cache: "Caché de la nube",
    tool_running: "Ejecutando {command}",
    tool_editing: "Editando {file}",
    tool_writing: "Escribiendo {file}",
    tool_reading: "Leyendo {file}",
    tool_searching: "Buscando {pattern}",
    tool_subagent: "Subagente: {description}",
    tool_web_search: "Buscando en la web: {query}",
    tool_skill: "Skill {name}",
    a_command: "un comando",
    a_file: "un archivo",
    a_page: "una página",
    a_tool: "herramienta",
    doctor_title: "remote-sessions doctor",
    doctor_platform: "Plataforma",
    doctor_config: "Archivo de configuración",
    doctor_claude_dir: "Carpeta de Claude",
    doctor_sessions: "Registro de sesiones",
    doctor_transcripts: "Conversaciones",
    doctor_language: "Idioma",
    doctor_found: "está",
    doctor_missing: "no está",
    doctor_files: "{count} archivos",
    doctor_from: "de {source}",
    doctor_problem: "Problema: {message}",
  },
};

/** @typedef {keyof typeof STRINGS.en} MessageCode */

/**
 * @param {string} text
 * @param {Vars} vars
 */
function format(text, vars) {
  return text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
}

/**
 * A translator for one language. Falls back to English for a missing key.
 * @param {Language} language
 * @returns {(code: MessageCode, vars?: Vars) => string}
 */
export function translator(language) {
  /** @type {Record<string, string>} */
  const table = STRINGS[language] ?? STRINGS.en;
  return (code, vars = {}) => format(table[code] ?? STRINGS.en[code] ?? code, vars);
}
