#!/usr/bin/env bun
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Args as PiParsedArgs } from "@earendil-works/pi-coding-agent";
import {
  buildPituiResumeArgv,
  createProgramResumeReporter,
  resolvePituiCommandPrefix,
} from "./runtime/program-resume.ts";
import type { PiRuntimeBridgeOptions } from "./runtime/session-bridge.ts";
import type { Skin, SkinId } from "./state/types.ts";
import { VERSION } from "./version.ts";

/** Pi CLI subcommands delegated directly to `@earendil-works/pi-coding-agent`'s `main()`. */
export const PI_SUBCOMMANDS = [
  "install",
  "remove",
  "uninstall",
  "update",
  "list",
  "config",
  "auth",
  "mcp",
] as const;

export type PiSubcommand = (typeof PI_SUBCOMMANDS)[number];

const PI_SUBCOMMAND_SET = new Set<string>(PI_SUBCOMMANDS);

/** Known Pi CLI flags that accept a value argument and should support `--flag=value` normalization. */
export const PI_VALUE_FLAGS = new Set<string>([
  "--model",
  "--provider",
  "--api-key",
  "--thinking",
  "--models",
  "--system-prompt",
  "--append-system-prompt",
  "--name",
  "--session",
  "--session-id",
  "--fork",
  "--session-dir",
  "--tools",
  "--exclude-tools",
  "--extension",
  "--skill",
  "--prompt-template",
  "--theme",
  "--use-theme",
  "--mode",
  "--export",
  "--tui-mode",
  "--agent-dir",
  "--list-models",
]);

/** Parsed command-line arguments for `pitui`. */
export interface CliArgs {
  help: boolean;
  version: boolean;
  skin: SkinId;
  demo: boolean;
  cwd?: string;
  /** Remaining arguments forwarded to Pi (with pitui-only flags removed). */
  piArgs: string[];
  /** Detected Pi subcommand, if present. */
  subcommand?: PiSubcommand;
}

/** Result of extracting `--agent-dir` from Pi CLI arguments. */
export type AgentDirArgResult =
  | { kind: "ok"; args: string[]; agentDir?: string }
  | { kind: "error"; message: string };

/** Expand a leading `~` or `~/` to the current user's home directory. */
export function expandTildePath(input: string): string {
  if (input === "~") {
    return homedir();
  }
  if (input.startsWith("~/")) {
    return join(homedir(), input.slice(2));
  }
  return input;
}

function readFlagValue(
  argv: readonly string[],
  index: number,
  flagName: string,
): {
  value: string | undefined;
  consumedNext: boolean;
} {
  const current = argv[index];
  const prefix = `${flagName}=`;
  if (current?.startsWith(prefix)) {
    return { value: current.slice(prefix.length), consumedNext: false };
  }
  const next = argv[index + 1];
  if (next !== undefined && !next.startsWith("-")) {
    return { value: next, consumedNext: true };
  }
  return { value: undefined, consumedNext: false };
}

/**
 * Normalize `--flag=value` into `["--flag", "value"]` for known Pi value flags before `--`.
 * Unknown `--flag=value` flags (e.g. extension flags) are left intact for Pi's `parseArgs()`.
 */
export function normalizePiArgs(piArgs: readonly string[]): string[] {
  const normalized: string[] = [];
  for (let i = 0; i < piArgs.length; i++) {
    const arg = piArgs[i];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--") {
      normalized.push(...piArgs.slice(i));
      break;
    }
    const eqIndex = arg.indexOf("=");
    if (eqIndex > 0) {
      const flag = arg.slice(0, eqIndex);
      if (PI_VALUE_FLAGS.has(flag)) {
        normalized.push(flag, arg.slice(eqIndex + 1));
        continue;
      }
    }
    normalized.push(arg);
  }
  return normalized;
}

/**
 * Extract `--agent-dir <dir>` (or `--agent-dir=<dir>`) before `--` and resolve it
 * to an absolute path, matching Pi's `applyAgentDirArg()` behavior.
 */
export function extractAgentDirArg(piArgs: readonly string[]): AgentDirArgResult {
  const normalized = normalizePiArgs(piArgs);
  const rest: string[] = [];
  let agentDir: string | undefined;

  for (let i = 0; i < normalized.length; i++) {
    const arg = normalized[i];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--") {
      rest.push(...normalized.slice(i));
      break;
    }
    if (arg !== "--agent-dir") {
      rest.push(arg);
      continue;
    }
    const next = normalized[++i];
    if (!next) {
      return { kind: "error", message: "--agent-dir requires a directory" };
    }
    agentDir = resolve(expandTildePath(next));
  }

  return agentDir !== undefined ? { kind: "ok", args: rest, agentDir } : { kind: "ok", args: rest };
}

/** Detect whether `piArgs` invokes a Pi CLI subcommand (skipping leading `--agent-dir`/`--offline`). */
export function detectPiSubcommand(piArgs: readonly string[]): PiSubcommand | undefined {
  const normalized = normalizePiArgs(piArgs);
  for (let i = 0; i < normalized.length; i++) {
    const arg = normalized[i];
    if (arg === undefined || arg === "--") {
      return undefined;
    }
    if (arg === "--agent-dir") {
      i++;
      continue;
    }
    if (arg === "--offline") {
      continue;
    }
    return PI_SUBCOMMAND_SET.has(arg) ? (arg as PiSubcommand) : undefined;
  }
  return undefined;
}

function hasTopLevelFlag(piArgs: readonly string[], ...flags: string[]): boolean {
  const flagSet = new Set(flags);
  for (const arg of piArgs) {
    if (arg === "--") {
      return false;
    }
    if (flagSet.has(arg)) {
      return true;
    }
  }
  return false;
}

/** Check whether `piArgs` contains non-interactive or utility Pi flags before `--`. */
export function hasNonInteractivePiFlag(piArgs: readonly string[]): boolean {
  const normalized = normalizePiArgs(piArgs);
  for (const arg of normalized) {
    if (arg === "--") {
      return false;
    }
    if (
      arg === "-p" ||
      arg === "--print" ||
      arg === "--mode" ||
      arg === "--export" ||
      arg === "--list-models"
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Determine whether `pitui` should delegate directly to `@earendil-works/pi-coding-agent`'s `main()`.
 * Delegates for Pi subcommands, non-interactive/utility flags, or non-TTY stdin/stdout (when not `--demo`/`--help`/`--version`).
 */
export function shouldDelegateToPiMain(
  args: Pick<CliArgs, "subcommand" | "piArgs" | "demo" | "help" | "version">,
  tty?: { stdinIsTTY?: boolean; stdoutIsTTY?: boolean },
): boolean {
  if (args.subcommand !== undefined) {
    return true;
  }
  if (hasNonInteractivePiFlag(args.piArgs)) {
    return true;
  }
  if (args.help || args.version || args.demo) {
    return false;
  }
  const stdinIsTTY = tty?.stdinIsTTY ?? Boolean(process.stdin.isTTY);
  const stdoutIsTTY = tty?.stdoutIsTTY ?? Boolean(process.stdout.isTTY);
  return !stdinIsTTY || !stdoutIsTTY;
}

/**
 * Extract only pitui-specific non-conflicting flags (`--skin`, `--demo`, `--cwd`) before `--`
 * and preserve every other flag, subcommand, `@file`, and positional argument in `piArgs`.
 */
export function parseCliArgs(argv: readonly string[]): CliArgs {
  let skin: SkinId = "modern";
  let demo = false;
  let cwd: string | undefined;
  const piArgs: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--") {
      piArgs.push(...argv.slice(i));
      break;
    }

    if (arg === "--demo") {
      demo = true;
    } else if (arg === "--skin" || arg.startsWith("--skin=")) {
      const { value, consumedNext } = readFlagValue(argv, i, "--skin");
      if (value === "modern" || value === "win95") {
        skin = value;
      }
      if (consumedNext) {
        i++;
      }
    } else if (arg === "--cwd" || arg.startsWith("--cwd=")) {
      const { value, consumedNext } = readFlagValue(argv, i, "--cwd");
      if (value) {
        cwd = value;
      }
      if (consumedNext) {
        i++;
      }
    } else {
      piArgs.push(arg);
    }
  }

  const subcommand = detectPiSubcommand(piArgs);
  const help = subcommand === undefined && hasTopLevelFlag(piArgs, "-h", "--help");
  const version = subcommand === undefined && hasTopLevelFlag(piArgs, "-v", "--version");

  return {
    help,
    version,
    skin,
    demo,
    ...(cwd !== undefined ? { cwd } : {}),
    piArgs,
    ...(subcommand !== undefined ? { subcommand } : {}),
  };
}

/** Map parsed Pi CLI arguments plus pitui launch options into `PiRuntimeBridgeOptions`. */
export function buildBridgeOptionsFromPiArgs(
  parsed: PiParsedArgs,
  overrides: {
    cwd?: string;
    agentDir?: string;
    skin?: SkinId;
    demo?: boolean;
    resolveSkin?: (id: SkinId) => Skin;
    onRequestRender?: () => void;
    onQuit?: () => void;
  } = {},
): PiRuntimeBridgeOptions {
  return {
    cwd: overrides.cwd,
    agentDir: overrides.agentDir,
    skin: overrides.skin ?? "modern",
    demo: overrides.demo ?? false,
    model: parsed.model,
    provider: parsed.provider,
    apiKey: parsed.apiKey,
    thinking: parsed.thinking,
    models: parsed.models,
    continueSession: parsed.continue,
    resume: parsed.resume,
    session: parsed.session,
    sessionId: parsed.sessionId,
    fork: parsed.fork,
    sessionDir: parsed.sessionDir,
    noSession: parsed.noSession,
    name: parsed.name,
    tools: parsed.tools,
    excludeTools: parsed.excludeTools,
    noTools: parsed.noTools,
    noBuiltinTools: parsed.noBuiltinTools,
    extensions: parsed.extensions,
    noExtensions: parsed.noExtensions,
    noMcp: parsed.noMcp,
    skills: parsed.skills,
    noSkills: parsed.noSkills,
    promptTemplates: parsed.promptTemplates,
    noPromptTemplates: parsed.noPromptTemplates,
    themes: parsed.themes,
    useTheme: parsed.useTheme,
    noThemes: parsed.noThemes,
    noContextFiles: parsed.noContextFiles,
    systemPrompt: parsed.systemPrompt,
    appendSystemPrompt: parsed.appendSystemPrompt,
    offline: parsed.offline,
    verbose: parsed.verbose,
    projectTrustOverride: parsed.projectTrustOverride,
    fileArgs: parsed.fileArgs,
    messages: parsed.messages,
    unknownFlags: parsed.unknownFlags,
    resolveSkin: overrides.resolveSkin,
    onRequestRender: overrides.onRequestRender,
    onQuit: overrides.onQuit,
  };
}

/** Format CLI usage and flag documentation. */
export function formatHelp(): string {
  return [
    `pitui v${VERSION} — Animated terminal UI for Pi`,
    "",
    "Usage: pitui [options] [--] [@files...] [prompt...]",
    "       pitui <install|remove|uninstall|update|list|config|auth|mcp> [args...]",
    "",
    "pitui options:",
    "  --skin <modern|win95>  Select initial UI skin (default: modern)",
    "  --demo                 Launch interactive animated showcase without API calls",
    "  --cwd <dir>            Working directory for the session or subcommand",
    "  -v, --version          Print version and exit",
    "  -h, --help             Show this help message",
    "",
    "Forwarded Pi options (all Pi & extension flags supported):",
    "  --model <pattern>      Model ID or provider/id (with optional :<thinking>)",
    "  --provider <name>      Provider to search for --model",
    "  --thinking <level>     Thinking level (off|minimal|low|medium|high|xhigh|max)",
    "  --models <patterns>    Comma-separated scoped models for cycling",
    "  -c, --continue         Continue the most recent session for cwd",
    "  -r, --resume           Resume a previous session",
    "  --session <path|id>    Open a session by path or ID",
    "  --fork <path|id>       Fork a session into the current directory",
    "  --no-session           Run with an in-memory session (do not persist)",
    "  -e, --extension <path> Load an additional extension",
    "  -t, --tools <list>     Restrict enabled tools",
    "  -p, --print            Non-interactive print mode (delegates to Pi)",
    "  --mode <text|json|rpc> Output mode (delegates to Pi)",
    "  --export <file>        Export a session to HTML (delegates to Pi)",
    "  --list-models [query]  List available models (delegates to Pi)",
    "  --agent-dir <dir>      Override PI_CODING_AGENT_DIR",
  ].join("\n");
}

/** Delegate directly to `@earendil-works/pi-coding-agent`'s `main()`. */
export async function delegateToPiMain(
  piArgs: readonly string[],
  cwd?: string,
  mainFn?: (args: string[]) => Promise<void>,
): Promise<number> {
  if (cwd) {
    process.chdir(resolve(expandTildePath(cwd)));
  }
  const runMain = mainFn ?? (await import("@earendil-works/pi-coding-agent")).main;
  await runMain(normalizePiArgs(piArgs));
  return typeof process.exitCode === "number" ? process.exitCode : 0;
}

/** Runtime launch options for `runPitui`. */
export interface RunPituiOptions extends Partial<CliArgs> {
  resolveSkin?: (id: SkinId) => Skin;
  fps?: number;
}

/**
 * Boot the Pi runtime bridge and run the `vercel-labs/tui` interactive application loop,
 * ensuring terminal restoration and `runtime.dispose()` on exit.
 */
export async function runPitui(options: RunPituiOptions = {}): Promise<number> {
  // Capture and immediately strip OSC7577_TOKEN before spawning any child processes or extensions.
  const resumeReporter = createProgramResumeReporter();

  if (options.cwd) {
    process.chdir(resolve(expandTildePath(options.cwd)));
  }

  const agentDirResult = extractAgentDirArg(options.piArgs ?? []);
  if (agentDirResult.kind === "error") {
    console.error(`Error: ${agentDirResult.message}`);
    return 1;
  }
  if (agentDirResult.agentDir) {
    process.env.PI_CODING_AGENT_DIR = agentDirResult.agentDir;
  }

  const [{ parseArgs }, { runApp }, { createPiRuntimeBridge }] = await Promise.all([
    import("@earendil-works/pi-coding-agent"),
    import("tui"),
    import("./runtime/session-bridge.ts"),
  ]);

  const parsed = parseArgs(agentDirResult.args);
  if (parsed.diagnostics.length > 0) {
    for (const diagnostic of parsed.diagnostics) {
      const prefix = diagnostic.type === "error" ? "Error" : "Warning";
      console.error(`${prefix}: ${diagnostic.message}`);
    }
    if (parsed.diagnostics.some((diagnostic) => diagnostic.type === "error")) {
      return 1;
    }
  }

  if (parsed.offline) {
    process.env.PI_OFFLINE = "1";
    process.env.PI_SKIP_VERSION_CHECK = "1";
  }

  let app: ReturnType<typeof runApp> | null = null;
  let userQuit = false;
  let terminatedBySignal = false;

  const bridgeOptions = buildBridgeOptionsFromPiArgs(parsed, {
    cwd: options.cwd ? resolve(expandTildePath(options.cwd)) : undefined,
    agentDir: agentDirResult.agentDir,
    skin: options.skin ?? "modern",
    demo: options.demo ?? false,
    resolveSkin: options.resolveSkin,
    onRequestRender: () => {
      app?.redraw();
    },
    onQuit: () => {
      userQuit = true;
      app?.stop();
    },
  });

  const bridge = await createPiRuntimeBridge(bridgeOptions);
  const commandPrefix = resolvePituiCommandPrefix();
  const resolvedSessionDir = parsed.sessionDir
    ? resolve(expandTildePath(parsed.sessionDir))
    : undefined;

  const reportCurrentResumeState = (reportOpts?: { force?: boolean }): void => {
    if (!resumeReporter.isEnabled()) {
      return;
    }
    const state = bridge.store.getState();
    const argv = buildPituiResumeArgv({
      commandPrefix,
      skin: state.skin,
      demo: options.demo ?? false,
      sessionFile: bridge.session?.sessionFile,
      noSession: parsed.noSession,
      agentDir: agentDirResult.agentDir,
      sessionDir: resolvedSessionDir,
      offline: parsed.offline,
      noExtensions: parsed.noExtensions,
      noMcp: parsed.noMcp,
      noSkills: parsed.noSkills,
      noPromptTemplates: parsed.noPromptTemplates,
      noThemes: parsed.noThemes,
      noContextFiles: parsed.noContextFiles,
      noTools: parsed.noTools,
      noBuiltinTools: parsed.noBuiltinTools,
      tools: parsed.tools,
      excludeTools: parsed.excludeTools,
      extensions: parsed.extensions,
      skills: parsed.skills,
      promptTemplates: parsed.promptTemplates,
      themes: parsed.themes,
      useTheme: parsed.useTheme,
      models: parsed.models,
    });
    resumeReporter.report({ argv, cwd: state.cwd }, reportOpts);
  };

  app = runApp({
    mouse: true,
    ...(options.fps !== undefined ? { fps: options.fps } : {}),
    view(frame) {
      bridge.render(frame);
    },
    keys(key) {
      return bridge.handleKey(key);
    },
  });

  reportCurrentResumeState();
  const unsubResume = resumeReporter.isEnabled()
    ? bridge.store.subscribe(() => {
        reportCurrentResumeState();
      })
    : null;

  const handleTerminationSignal = (): void => {
    terminatedBySignal = true;
    app?.stop();
  };
  const handleContinueSignal = (): void => {
    reportCurrentResumeState({ force: true });
  };
  process.once("SIGTERM", handleTerminationSignal);
  try {
    process.once("SIGHUP", handleTerminationSignal);
    process.on("SIGCONT", handleContinueSignal);
  } catch {
    // Ignore on platforms without POSIX SIGHUP/SIGCONT.
  }

  let exitCode = 1;
  try {
    exitCode = await app.done();
    return exitCode;
  } finally {
    unsubResume?.();
    process.off("SIGTERM", handleTerminationSignal);
    try {
      process.off("SIGHUP", handleTerminationSignal);
      process.off("SIGCONT", handleContinueSignal);
    } catch {
      // Ignore on platforms without POSIX SIGHUP/SIGCONT.
    }
    if (userQuit && !terminatedBySignal && exitCode === 0) {
      resumeReporter.clear();
    }
    await bridge.dispose();
  }
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2));
  if (shouldDelegateToPiMain(args)) {
    const code = await delegateToPiMain(args.piArgs, args.cwd);
    process.exit(code);
  }
  if (args.version) {
    console.log(`pitui ${VERSION}`);
    process.exit(0);
  }
  if (args.help) {
    console.log(formatHelp());
    process.exit(0);
  }
  const code = await runPitui(args);
  process.exit(code);
}
