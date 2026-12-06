#!/usr/bin/env bun
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Skin, SkinId } from "./state/types.ts";
import { VERSION } from "./version.ts";

/** Parsed command-line arguments for `pi-tui`. */
export interface CliArgs {
  help: boolean;
  version: boolean;
  skin: SkinId;
  demo: boolean;
  continueSession?: boolean;
  resume?: string | true;
  model?: string;
  provider?: string;
  thinking?: ThinkingLevel;
  noSession?: boolean;
  cwd?: string;
  prompt?: string;
}

const VALID_THINKING_LEVELS = new Set<ThinkingLevel>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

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

/** Parse CLI flags and positional initial prompt arguments. */
export function parseCliArgs(argv: readonly string[]): CliArgs {
  let help = false;
  let version = false;
  let skin: SkinId = "modern";
  let demo = false;
  let continueSession: boolean | undefined;
  let resume: string | true | undefined;
  let model: string | undefined;
  let provider: string | undefined;
  let thinking: ThinkingLevel | undefined;
  let noSession: boolean | undefined;
  let cwd: string | undefined;
  const positional: string[] = [];

  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (afterDoubleDash) {
      positional.push(arg);
      continue;
    }

    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }

    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "-v" || arg === "--version") {
      version = true;
    } else if (arg === "--demo") {
      demo = true;
    } else if (arg === "-c" || arg === "--continue") {
      continueSession = true;
    } else if (arg === "--no-session") {
      noSession = true;
    } else if (arg === "-r" || arg === "--resume" || arg.startsWith("--resume=")) {
      if (arg.startsWith("--resume=")) {
        const value = arg.slice("--resume=".length);
        resume = value.length > 0 ? value : true;
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          resume = next;
          i++;
        } else {
          resume = true;
        }
      }
    } else if (arg === "--skin" || arg.startsWith("--skin=")) {
      const { value, consumedNext } = readFlagValue(argv, i, "--skin");
      if (value === "modern" || value === "win95") {
        skin = value;
      }
      if (consumedNext) {
        i++;
      }
    } else if (arg === "--model" || arg.startsWith("--model=")) {
      const { value, consumedNext } = readFlagValue(argv, i, "--model");
      if (value) {
        model = value;
      }
      if (consumedNext) {
        i++;
      }
    } else if (arg === "--provider" || arg.startsWith("--provider=")) {
      const { value, consumedNext } = readFlagValue(argv, i, "--provider");
      if (value) {
        provider = value;
      }
      if (consumedNext) {
        i++;
      }
    } else if (arg === "--thinking" || arg.startsWith("--thinking=")) {
      const { value, consumedNext } = readFlagValue(argv, i, "--thinking");
      if (value && VALID_THINKING_LEVELS.has(value as ThinkingLevel)) {
        thinking = value as ThinkingLevel;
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
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    }
  }

  const prompt = positional.length > 0 ? positional.join(" ") : undefined;

  return {
    help,
    version,
    skin,
    demo,
    ...(continueSession !== undefined ? { continueSession } : {}),
    ...(resume !== undefined ? { resume } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(thinking !== undefined ? { thinking } : {}),
    ...(noSession !== undefined ? { noSession } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

/** Format CLI usage and flag documentation. */
export function formatHelp(): string {
  return [
    `pi-tui v${VERSION} — Animated terminal UI for Pi`,
    "",
    "Usage: pi-tui [options] [prompt...]",
    "",
    "Options:",
    "  --skin <modern|win95>  Select initial UI skin (default: modern)",
    "  --demo                 Launch interactive animated showcase without API calls",
    "  -c, --continue         Continue the most recent session for cwd",
    "  -r, --resume [id]      Resume a session by id/path (or most recent)",
    "  --model <spec>         Initial model id or provider/id pattern",
    "  --provider <name>      Restrict model resolution to provider",
    "  --thinking <level>     Thinking level (off|minimal|low|medium|high|xhigh|max)",
    "  --no-session           Run with an in-memory session (do not persist)",
    "  --cwd <dir>            Working directory for the Pi session",
    "  -v, --version          Print version and exit",
    "  -h, --help             Show this help message",
  ].join("\n");
}

/** Runtime launch options for `runPiTui`. */
export interface RunPiTuiOptions extends Partial<CliArgs> {
  resolveSkin?: (id: SkinId) => Skin;
  fps?: number;
}

/**
 * Boot the Pi runtime bridge and run the `vercel-labs/tui` interactive application loop,
 * ensuring terminal restoration and `runtime.dispose()` on exit.
 */
export async function runPiTui(options: RunPiTuiOptions = {}): Promise<number> {
  const [{ runApp }, { createPiRuntimeBridge }] = await Promise.all([
    import("tui"),
    import("./runtime/session-bridge.ts"),
  ]);

  let app: ReturnType<typeof runApp> | null = null;
  const bridge = await createPiRuntimeBridge({
    cwd: options.cwd,
    skin: options.skin ?? "modern",
    demo: options.demo ?? false,
    continueSession: options.continueSession,
    resume: options.resume,
    model: options.model,
    provider: options.provider,
    thinking: options.thinking,
    noSession: options.noSession,
    initialPrompt: options.prompt,
    resolveSkin: options.resolveSkin,
    onRequestRender: () => {
      app?.redraw();
    },
    onQuit: () => {
      app?.stop();
    },
  });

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

  const handleSignal = (): void => {
    app?.stop();
  };
  process.once("SIGTERM", handleSignal);

  try {
    return await app.done();
  } finally {
    process.off("SIGTERM", handleSignal);
    await bridge.dispose();
  }
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.version) {
    console.log(`pi-tui ${VERSION}`);
    process.exit(0);
  }
  if (args.help) {
    console.log(formatHelp());
    process.exit(0);
  }
  const code = await runPiTui(args);
  process.exit(code);
}
