import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import type { SkinId } from "../state/types.ts";

/** Environment variable supplied by OSC 7577-capable terminals. */
export const OSC7577_ENV_VAR = "OSC7577_TOKEN";

/** Spec minimum supported total sequence length in bytes. */
export const OSC7577_MAX_BYTES = 2048;

/** Spec minimum supported argv element count. */
export const OSC7577_MAX_ARGV = 64;

const OSC7577_PREFIX = "\x1b]7577;";
const OSC7577_ST = "\x1b\\";

/** Return true if `value` contains forbidden C0, DEL, or C1 control characters. */
export function hasOsc7577ControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

/**
 * Return true if `value` is an absolute POSIX or Windows path allowed by OSC 7577.
 * Rejects relative paths, drive-relative paths (`C:foo`), and `/C:/...` file-URL forms.
 */
export function isOsc7577AbsolutePath(value: string): boolean {
  if (value.length === 0 || hasOsc7577ControlChars(value)) {
    return false;
  }
  // Reject file-URL Windows form like `/C:/Users/...`
  if (/^\/[A-Za-z]:[\\/]/.test(value)) {
    return false;
  }
  // POSIX absolute path
  if (value.startsWith("/")) {
    return true;
  }
  // Windows drive-letter absolute path (`C:\...` or `C:/...`)
  if (/^[A-Za-z]:[\\/]/.test(value)) {
    return true;
  }
  // Windows UNC share (`\\server\share...`)
  if (/^\\\\[^\\]+\\[^\\]+/.test(value)) {
    return true;
  }
  return false;
}

/**
 * Return true if `arg0` is either a valid bare command name (no `/`, `\`, drive letter,
 * or leading `-`) or an absolute path.
 */
export function isValidOsc7577Argv0(arg0: string): boolean {
  if (arg0.length === 0 || hasOsc7577ControlChars(arg0)) {
    return false;
  }
  if (isOsc7577AbsolutePath(arg0)) {
    return true;
  }
  // Bare command name: no slash, backslash, drive letter, and cannot start with `-`.
  if (arg0.startsWith("-")) {
    return false;
  }
  if (arg0.includes("/") || arg0.includes("\\") || /^[A-Za-z]:/.test(arg0)) {
    return false;
  }
  return true;
}

/**
 * Compute the 64-character lowercase hex SHA-256 MAC for an OSC 7577 body:
 * `SHA256(bodyWithoutMac + ":" + token)`.
 */
export function computeOsc7577Mac(bodyWithoutMac: string, token: string): string {
  return createHash("sha256").update(`${bodyWithoutMac}:${token}`, "utf8").digest("hex");
}

function encodeBase64Utf8(value: string): string {
  return Buffer.from(value, "utf8").toString("base64");
}

/** Encode an OSC 7577 resume report sequence, or `null` if invalid or over protocol limits. */
export function encodeOsc7577Report(options: {
  pid: number;
  time: number;
  argv: readonly string[];
  cwd?: string;
  token: string;
}): string | null {
  const { pid, time, argv, cwd, token } = options;
  if (!Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  if (!Number.isInteger(time) || time <= 0) {
    return null;
  }
  if (token.length === 0) {
    return null;
  }
  if (argv.length === 0 || argv.length > OSC7577_MAX_ARGV) {
    return null;
  }
  const arg0 = argv[0];
  if (arg0 === undefined || !isValidOsc7577Argv0(arg0)) {
    return null;
  }
  for (const arg of argv) {
    if (hasOsc7577ControlChars(arg)) {
      return null;
    }
  }
  if (cwd !== undefined && !isOsc7577AbsolutePath(cwd)) {
    return null;
  }

  const encodedArgv = argv.map(encodeBase64Utf8).join(",");
  const body =
    cwd !== undefined
      ? `pid=${pid}:time=${time}:argv=${encodedArgv}:cwd=${encodeBase64Utf8(cwd)}`
      : `pid=${pid}:time=${time}:argv=${encodedArgv}`;

  const mac = computeOsc7577Mac(body, token);
  const sequence = `${OSC7577_PREFIX}${body}:mac=${mac}${OSC7577_ST}`;

  if (Buffer.byteLength(sequence, "utf8") > OSC7577_MAX_BYTES) {
    return null;
  }
  return sequence;
}

/** Encode an OSC 7577 `clear=1` sequence to remove the terminal's resume record. */
export function encodeOsc7577Clear(options: {
  pid: number;
  time: number;
  token: string;
}): string | null {
  const { pid, time, token } = options;
  if (!Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  if (!Number.isInteger(time) || time <= 0) {
    return null;
  }
  if (token.length === 0) {
    return null;
  }

  const body = `pid=${pid}:time=${time}:clear=1`;
  const mac = computeOsc7577Mac(body, token);
  return `${OSC7577_PREFIX}${body}:mac=${mac}${OSC7577_ST}`;
}

function isBunCompiledScript(scriptPath: string | undefined): boolean {
  if (!scriptPath) {
    return true;
  }
  return scriptPath.startsWith("/$bunfs/") || /^[A-Za-z]:\\~BUN\\/i.test(scriptPath);
}

/**
 * Determine the executable command prefix to relaunch `pitui`.
 * Prefers bare `"pitui"` when running a compiled binary available on `PATH` (so upgrades survive),
 * falls back to the absolute executable path, or `["bun", "<abs-cli-path>"]` in script mode.
 */
export function resolvePituiCommandPrefix(options?: {
  execPath?: string;
  scriptPath?: string;
  which?: (cmd: string) => string | null;
}): string[] {
  const execPath = options?.execPath ?? process.execPath;
  const scriptPath = options?.scriptPath ?? process.argv[1];
  const which = options?.which ?? ((cmd: string) => Bun.which(cmd));

  if (isBunCompiledScript(scriptPath)) {
    const exeName = basename(execPath).toLowerCase();
    if ((exeName === "pitui" || exeName === "pitui.exe") && which("pitui")) {
      return ["pitui"];
    }
    if (isOsc7577AbsolutePath(execPath)) {
      return [execPath];
    }
    return ["pitui"];
  }

  const bunCmd = which("bun") ? "bun" : isOsc7577AbsolutePath(execPath) ? execPath : "bun";
  return [bunCmd, resolve(scriptPath as string)];
}

/** Options describing the active `pitui` state for building a safe, idempotent resume `argv`. */
export interface PituiResumeArgvOptions {
  commandPrefix: readonly string[];
  skin: SkinId;
  demo?: boolean;
  sessionFile?: string;
  noSession?: boolean;
  agentDir?: string;
  sessionDir?: string;
  offline?: boolean;
  noExtensions?: boolean;
  noMcp?: boolean;
  noSkills?: boolean;
  noPromptTemplates?: boolean;
  noThemes?: boolean;
  noContextFiles?: boolean;
  noTools?: boolean;
  noBuiltinTools?: boolean;
  tools?: readonly string[];
  excludeTools?: readonly string[];
  extensions?: readonly string[];
  skills?: readonly string[];
  promptTemplates?: readonly string[];
  themes?: readonly string[];
  useTheme?: string;
  models?: readonly string[];
}

/**
 * Build a safe, repeatable `argv` for relaunching `pitui` in its current state.
 * Deliberately excludes secrets (`--api-key`), one-shot prompts/files, and non-idempotent flags (`--fork`).
 */
export function buildPituiResumeArgv(options: PituiResumeArgvOptions): string[] {
  const argv = [...options.commandPrefix];

  if (options.skin !== "modern") {
    argv.push("--skin", options.skin);
  }

  if (options.demo) {
    argv.push("--demo");
  } else if (options.noSession) {
    argv.push("--no-session");
  } else if (options.sessionFile) {
    argv.push("--session", resolve(options.sessionFile));
  }

  if (options.agentDir) {
    argv.push("--agent-dir", resolve(options.agentDir));
  }
  if (options.sessionDir) {
    argv.push("--session-dir", resolve(options.sessionDir));
  }
  if (options.offline) {
    argv.push("--offline");
  }
  if (options.noExtensions) {
    argv.push("--no-extensions");
  }
  if (options.noMcp) {
    argv.push("--no-mcp");
  }
  if (options.noSkills) {
    argv.push("--no-skills");
  }
  if (options.noPromptTemplates) {
    argv.push("--no-prompt-templates");
  }
  if (options.noThemes) {
    argv.push("--no-themes");
  }
  if (options.noContextFiles) {
    argv.push("--no-context-files");
  }
  if (options.noTools) {
    argv.push("--no-tools");
  }
  if (options.noBuiltinTools) {
    argv.push("--no-builtin-tools");
  }
  if (options.tools && options.tools.length > 0) {
    argv.push("--tools", options.tools.join(","));
  }
  if (options.excludeTools && options.excludeTools.length > 0) {
    argv.push("--exclude-tools", options.excludeTools.join(","));
  }
  if (options.models && options.models.length > 0) {
    argv.push("--models", options.models.join(","));
  }
  if (options.useTheme) {
    argv.push("--use-theme", options.useTheme);
  }
  if (options.extensions) {
    for (const ext of options.extensions) {
      argv.push("--extension", ext);
    }
  }
  if (options.skills) {
    for (const skill of options.skills) {
      argv.push("--skill", skill);
    }
  }
  if (options.promptTemplates) {
    for (const template of options.promptTemplates) {
      argv.push("--prompt-template", template);
    }
  }
  if (options.themes) {
    for (const theme of options.themes) {
      argv.push("--theme", theme);
    }
  }

  return argv;
}

/** Stateful OSC 7577 reporter that keeps `OSC7577_TOKEN` private and strips it from child env. */
export interface ProgramResumeReporter {
  isEnabled(): boolean;
  report(state: { argv: readonly string[]; cwd?: string }, options?: { force?: boolean }): boolean;
  reassert(): boolean;
  clear(): boolean;
}

export interface ProgramResumeReporterOptions {
  env?: NodeJS.ProcessEnv;
  pid?: number;
  now?: () => number;
  write?: (sequence: string) => void;
  /** Strip `OSC7577_TOKEN` from `env` immediately on creation (default: true). */
  stripEnv?: boolean;
}

function defaultTerminalWriter(sequence: string): void {
  if (!process.stdout.isTTY) {
    return;
  }
  try {
    process.stdout.write(sequence);
  } catch {
    // Ignore write failures when the terminal has already closed (e.g. EPIPE/EIO).
  }
}

/**
 * Create an OSC 7577 Program Resume reporter.
 * Reads `OSC7577_TOKEN` once into a private closure and immediately deletes it from `env`
 * so child processes (bash tools, MCP servers, extensions) cannot inherit it.
 */
export function createProgramResumeReporter(
  options: ProgramResumeReporterOptions = {},
): ProgramResumeReporter {
  const env = options.env ?? process.env;
  const rawToken = env[OSC7577_ENV_VAR];
  const token = typeof rawToken === "string" && rawToken.length > 0 ? rawToken : null;

  if (options.stripEnv !== false && OSC7577_ENV_VAR in env) {
    delete env[OSC7577_ENV_VAR];
  }

  const pid = options.pid ?? process.pid;
  const now = options.now ?? (() => Date.now());
  const write = options.write ?? defaultTerminalWriter;

  let lastTime = 0;
  let hasActiveRecord = false;
  let lastPayloadKey: string | null = null;
  let lastState: { argv: string[]; cwd?: string } | null = null;

  const nextTimestamp = (): number => {
    const current = Math.floor(now() / 1000);
    lastTime = Math.max(current, lastTime, 1);
    return lastTime;
  };

  const clear = (): boolean => {
    if (!token || !hasActiveRecord) {
      return false;
    }
    const sequence = encodeOsc7577Clear({ pid, time: nextTimestamp(), token });
    if (!sequence) {
      return false;
    }
    write(sequence);
    hasActiveRecord = false;
    lastPayloadKey = null;
    lastState = null;
    return true;
  };

  const report = (
    state: { argv: readonly string[]; cwd?: string },
    reportOptions?: { force?: boolean },
  ): boolean => {
    if (!token) {
      return false;
    }
    const normalizedCwd = state.cwd !== undefined ? resolve(state.cwd) : undefined;
    const payloadKey = JSON.stringify({ argv: state.argv, cwd: normalizedCwd });
    if (!reportOptions?.force && payloadKey === lastPayloadKey) {
      return false;
    }

    const sequence = encodeOsc7577Report({
      pid,
      time: nextTimestamp(),
      argv: state.argv,
      cwd: normalizedCwd,
      token,
    });

    if (!sequence) {
      // Spec: if the new command cannot be reported, clear the earlier record so it is not resumed.
      if (hasActiveRecord) {
        clear();
      }
      return false;
    }

    write(sequence);
    hasActiveRecord = true;
    lastPayloadKey = payloadKey;
    lastState = {
      argv: [...state.argv],
      ...(normalizedCwd !== undefined ? { cwd: normalizedCwd } : {}),
    };
    return true;
  };

  const reassert = (): boolean => {
    if (!lastState) {
      return false;
    }
    return report(lastState, { force: true });
  };

  return {
    isEnabled: () => token !== null,
    report,
    reassert,
    clear,
  };
}
