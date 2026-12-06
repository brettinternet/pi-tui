import type { AppStore } from "../state/store.ts";
import type { ManagedExtensionUIContext } from "./ui-context.ts";

/** Configuration options for the interactive `--demo` driver. */
export interface DemoDriverOptions {
  store: AppStore;
  ui: ManagedExtensionUIContext;
  /** Automatically launch the initial showcase choreography on creation (default: true). */
  autoStart?: boolean;
  /** Scale factor for timer delays (1 = real-time, smaller = faster for tests). */
  timingScale?: number;
}

/** Interactive zero-API-key showcase controller for `--demo` mode. */
export interface DemoDriver {
  runTour(): void;
  handlePrompt(prompt: string): void;
  handleCommand(rawCommand: string): boolean;
  startLive(): void;
  stopLive(): void;
  toggleLive(): void;
  runCompaction(): void;
  triggerConfirm(): Promise<boolean>;
  triggerError(): void;
  abort(): void;
  dispose(): void;
}

const TOUR_MARKDOWN_CHUNKS = [
  "I audited the animation pipeline and found two high-leverage wins:\n\n",
  "1. **Zero-CPU idle scheduling** — only call `frame.animate()` while a spring, shader, or live voice channel is active.\n",
  "2. **Parallel tool batching** — stream `read`, `grep`, and `edit` concurrently with live diff micro-bars.\n\n",
  "Here is the spring-driven scheduler patch:\n\n",
  "```ts\n",
  'import { createSpring, type Frame } from "tui";\n\n',
  "export function stepRibbon(frame: Frame, target: number) {\n",
  "  const spring = createSpring(0, { stiffness: 300, damping: 24 });\n",
  "  spring.to(target);\n",
  "  return spring.update(frame);\n",
  "}\n",
  "```\n\n",
  "Try `/skin win95` (or `Alt+S`), `/live` (`Ctrl+L`), `/compact`, `/confirm`, `/error`, or type any prompt below.",
];

const DEMO_DIFF_OUTPUT = [
  "--- a/src/skins/transitions.ts",
  "+++ b/src/skins/transitions.ts",
  "@@ -12,6 +12,18 @@",
  "-  const duration = 600;",
  "-  const easing = linear;",
  "+  const duration = 380;",
  "+  const easing = easeInOutCubic;",
  "+  if (!active) {",
  "+    skin.render(ctx);",
  "+    return;",
  "+  }",
  "+  // Zero-CPU idle: request frames strictly while transitioning",
  "+  frame.animate();",
].join("\n");

const LIVE_SCRIPT: ReadonlyArray<{
  role: "user" | "assistant";
  phase: "listening" | "speaking";
  text: string;
}> = [
  {
    role: "user",
    phase: "listening",
    text: "Hey Pi, can you check how the Bayer dissolve handles narrow terminals?",
  },
  {
    role: "assistant",
    phase: "speaking",
    text: "Checked it — the diagonal wavefront clamps strip widths cleanly down to 60x18 cells with zero out-of-bounds writes.",
  },
  {
    role: "user",
    phase: "listening",
    text: "Nice! And does idle rest really drop to zero frames per second?",
  },
  {
    role: "assistant",
    phase: "speaking",
    text: "Yes! Springs, aurora ribbon, and transitions only call frame.animate while active, so rest stays at 0% CPU.",
  },
];

/**
 * Create the interactive zero-API-key demo driver powering `task demo:modern` and `task demo:win95`.
 */
export function createDemoDriver(options: DemoDriverOptions): DemoDriver {
  const { store, ui } = options;
  const scale = Math.max(0.01, options.timingScale ?? 1);

  const timers = new Set<ReturnType<typeof setTimeout>>();
  let liveInterval: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  let tourGeneration = 0;
  let toolSeq = 1;

  const delay = (ms: number): number => Math.max(1, Math.round(ms * scale));

  const schedule = (ms: number, fn: () => void, gen?: number): void => {
    if (disposed) {
      return;
    }
    const handle = setTimeout(() => {
      timers.delete(handle);
      if (disposed) {
        return;
      }
      if (gen !== undefined && gen !== tourGeneration) {
        return;
      }
      fn();
    }, delay(ms));
    timers.add(handle);
  };

  const clearScheduledTimers = (): void => {
    for (const handle of timers) {
      clearTimeout(handle);
    }
    timers.clear();
  };

  const stopLive = (): void => {
    if (liveInterval !== null) {
      clearInterval(liveInterval);
      liveInterval = null;
    }
    if (store.getState().live.active) {
      store.updateLiveState({ active: false, phase: "inactive" });
      store.pushToast("Live voice session ended", "info", 2200);
    }
  };

  const startLive = (): void => {
    if (disposed) {
      return;
    }
    if (liveInterval !== null) {
      clearInterval(liveInterval);
      liveInterval = null;
    }

    store.updateLiveState({
      active: true,
      phase: "listening",
      muted: false,
      workStatus: "pi-live duplex audio (simulated)",
    });
    store.pushToast("Simulated pi-live active (Space: mute, Esc / Ctrl+L: stop)", "success", 3200);

    let tick = 0;
    let scriptIdx = 0;
    let lastScriptTick = -100;

    const pushVoiceSample = (): void => {
      if (disposed || !store.getState().live.active) {
        stopLive();
        return;
      }

      const live = store.getState().live;
      const entry = LIVE_SCRIPT[scriptIdx % LIVE_SCRIPT.length];
      const ticksPerTurn = 48;

      if (tick - lastScriptTick >= ticksPerTurn) {
        lastScriptTick = tick;
        if (entry) {
          store.updateLiveState({
            phase: live.muted ? "muted" : entry.phase,
            workStatus:
              entry.phase === "speaking" ? "Synthesizing voice response…" : "Listening on mic…",
          });
          store.addLiveTranscript({
            role: entry.role,
            text: entry.text,
            final: true,
          });
        }
        scriptIdx += 1;
      }

      const t = tick * 0.19;
      const speechEnvelope = 0.52 + 0.34 * Math.sin(t * 1.4) + 0.14 * Math.sin(t * 3.7 + 0.9);
      const isUserSpeaking = scriptIdx % 2 === 1;
      const inputLvl = live.muted
        ? 0
        : isUserSpeaking
          ? Math.max(0.08, Math.min(0.96, speechEnvelope))
          : Math.max(0.02, 0.08 + 0.05 * Math.sin(t * 0.9));
      const outputLvl = !isUserSpeaking
        ? Math.max(0.12, Math.min(0.98, speechEnvelope * 1.04))
        : Math.max(0.02, 0.06 + 0.04 * Math.sin(t * 1.1));

      store.pushLiveLevels(inputLvl, outputLvl);
      tick += 1;
    };

    // Emit initial sample immediately so UI/tests see waveforms on the very next render
    pushVoiceSample();
    liveInterval = setInterval(pushVoiceSample, delay(65));
  };

  const toggleLive = (): void => {
    if (store.getState().live.active) {
      stopLive();
    } else {
      startLive();
    }
  };

  const runCompaction = (): void => {
    if (disposed) {
      return;
    }
    const gen = ++tourGeneration;
    const beforeTokens = Math.max(48_000, store.getState().metrics.contextTokens || 64_200);
    store.updateMetrics({
      contextTokens: beforeTokens,
      contextWindow: 200_000,
    });
    store.startCompaction({
      reason: "manual",
      tokensBefore: beforeTokens,
    });
    store.pushToast("Compacting conversation context…", "info", 2400);

    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      schedule(
        i * 110,
        () => {
          const frac = i / steps;
          store.updateCompactionProgress(frac);
          if (i === steps) {
            const afterTokens = Math.round(beforeTokens * 0.28);
            store.updateMetrics({
              contextTokens: afterTokens,
              contextWindow: 200_000,
            });
            store.finishCompaction(
              `Compacted ${beforeTokens.toLocaleString()} → ${afterTokens.toLocaleString()} tokens (72% freed)`,
            );
            store.pushToast("Context compacted — 72% freed", "success", 2800);
          }
        },
        gen,
      );
    }
  };

  const triggerConfirm = async (): Promise<boolean> => {
    const approved = await ui.confirm(
      "Apply production schema migration?",
      "It looks like you are trying to run 3 database migrations on prod-db. Approve execution?",
    );
    store.pushToast(
      approved ? "Migration approved — executing…" : "Migration cancelled by user",
      approved ? "success" : "warning",
      2800,
    );
    return approved;
  };

  const triggerError = (): void => {
    if (disposed) {
      return;
    }
    const gen = ++tourGeneration;
    store.setError("429 Rate limit exceeded — upstream provider throttled request");
    store.pushToast("Rate limit hit — scheduling automatic retry…", "error", 3200);

    schedule(
      450,
      () => {
        store.setRetry({
          active: true,
          attempt: 1,
          maxAttempts: 3,
          delayMs: 1200,
          errorMessage: "Retrying after 429 rate limit…",
          startedAt: Date.now(),
        });
      },
      gen,
    );

    schedule(
      1400,
      () => {
        store.clearRetry();
        store.setError(undefined);
        store.pushToast("Recovered from transient error", "success", 2600);
      },
      gen,
    );
  };

  const handlePrompt = (prompt: string): void => {
    if (disposed) {
      return;
    }
    const trimmed = prompt.trim();
    if (trimmed.length === 0) {
      return;
    }

    const gen = ++tourGeneration;
    store.addUserMessage(trimmed);
    store.setPhase("thinking");

    const toolId = `demo-tool-${toolSeq++}`;
    schedule(
      160,
      () => {
        store.startTool({
          id: toolId,
          name: "grep",
          args: { pattern: trimmed.slice(0, 32), path: "src/" },
        });
        store.updateTool(toolId, "Scanning src/skins/ and src/runtime/…");
      },
      gen,
    );

    schedule(
      620,
      () => {
        store.finishTool(toolId, {
          output: `src/skins/transitions.ts:42: match for "${trimmed.slice(0, 28)}"\nsrc/runtime/demo-driver.ts:18: interactive handler ready`,
        });
        store.startAssistantMessage({
          model: "claude-sonnet-4-5",
          provider: "anthropic",
        });
      },
      gen,
    );

    const replyChunks = [
      `Great question about **${trimmed.slice(0, 48)}**.\n\n`,
      "Here is a quick kinetic preview running locally with zero API calls:\n\n",
      "```ts\n",
      `export const query = ${JSON.stringify(trimmed.slice(0, 40))};\n`,
      'export const status = "ready";\n',
      "```\n\n",
      "Use `Ctrl+P` / `Ctrl+K` for the command palette, `Alt+S` to swap skins, or `/live` for voice waveforms.",
    ];

    replyChunks.forEach((chunk, index) => {
      schedule(
        700 + index * 90,
        () => {
          store.appendAssistantText(chunk);
        },
        gen,
      );
    });

    schedule(
      700 + replyChunks.length * 90 + 120,
      () => {
        store.finishAssistantMessage({
          usage: {
            input: 1240,
            output: 310,
            cacheRead: 8400,
            cacheWrite: 0,
            cost: 0.011,
          },
        });
      },
      gen,
    );
  };

  const runTour = (): void => {
    if (disposed) {
      return;
    }
    clearScheduledTimers();
    const gen = ++tourGeneration;

    store.clearTranscript();
    store.setSessionInfo({
      modelId: "claude-sonnet-4-5",
      provider: "anthropic",
      thinkingLevel: "high",
      title: "pi-tui — Interactive Demo",
      demoMode: true,
    });
    store.updateMetrics({
      inputTokens: 14_200,
      outputTokens: 3_600,
      cacheReadTokens: 24_800,
      totalTokens: 42_600,
      contextTokens: 42_600,
      contextWindow: 200_000,
      cost: 0.142,
    });

    store.addUserMessage("Refactor the animation scheduler and audit parallel tool latency");
    store.setPhase("thinking");

    const readId = `tour-read-${toolSeq++}`;
    const grepId = `tour-grep-${toolSeq++}`;
    const editId = `tour-edit-${toolSeq++}`;

    // Launch parallel tools; backdate edit startedAt slightly when scaled so Flying Files triggers
    schedule(
      140,
      () => {
        store.startTool({
          id: readId,
          name: "read",
          args: { path: "src/state/motion.ts" },
        });
        store.startTool({
          id: grepId,
          name: "grep",
          args: { pattern: "frame.animate", path: "src/" },
        });
        store.startTool({
          id: editId,
          name: "edit",
          args: {
            path: "src/skins/transitions.ts",
            oldText: "const duration = 600;\nconst easing = linear;",
            newText: "const duration = 380;\nconst easing = easeInOutCubic;\nframe.animate();",
          },
          // Ensure >1.5s elapsed threshold triggers Win95 Flying Files reliably
          now: Date.now() - 1650,
        });
      },
      gen,
    );

    schedule(
      520,
      () => {
        store.finishTool(readId, {
          output:
            "Read 148 lines from src/state/motion.ts (createTransition, createPeakHold, mixHex).",
        });
      },
      gen,
    );

    schedule(
      820,
      () => {
        store.finishTool(grepId, {
          output:
            "7 matches across src/skins/modern/ribbon.ts, src/skins/transitions.ts, src/skins/win95/clippy.ts",
        });
      },
      gen,
    );

    schedule(
      1850,
      () => {
        store.finishTool(editId, {
          output: DEMO_DIFF_OUTPUT,
        });
        store.startAssistantMessage({
          model: "claude-sonnet-4-5",
          provider: "anthropic",
        });
        store.appendAssistantThinking("Verifying zero-CPU idle invariants across both skins...");
      },
      gen,
    );

    TOUR_MARKDOWN_CHUNKS.forEach((chunk, idx) => {
      schedule(
        1980 + idx * 75,
        () => {
          store.appendAssistantText(chunk);
        },
        gen,
      );
    });

    schedule(
      1980 + TOUR_MARKDOWN_CHUNKS.length * 75 + 120,
      () => {
        store.finishAssistantMessage({
          usage: {
            input: 16_400,
            output: 1_280,
            cacheRead: 28_600,
            cacheWrite: 0,
            cost: 0.038,
          },
        });
      },
      gen,
    );
  };

  const handleCommand = (rawCommand: string): boolean => {
    const trimmed = rawCommand.trim();
    if (!trimmed.startsWith("/")) {
      return false;
    }
    const spaceIdx = trimmed.indexOf(" ");
    const cmdName = (spaceIdx >= 0 ? trimmed.slice(1, spaceIdx) : trimmed.slice(1)).toLowerCase();
    const cmdArg =
      spaceIdx >= 0
        ? trimmed
            .slice(spaceIdx + 1)
            .trim()
            .toLowerCase()
        : "";

    switch (cmdName) {
      case "live":
        toggleLive();
        return true;

      case "compact":
        runCompaction();
        return true;

      case "confirm":
        void triggerConfirm();
        return true;

      case "error":
        triggerError();
        return true;

      case "demo":
        if (cmdArg === "tour" || cmdArg === "") {
          runTour();
          return true;
        }
        return false;

      case "tour":
        runTour();
        return true;

      default:
        return false;
    }
  };

  const abort = (): void => {
    tourGeneration += 1;
    clearScheduledTimers();
    if (store.getState().compaction.active) {
      store.finishCompaction("Compaction aborted");
    }
    if (store.getState().retry.active) {
      store.clearRetry();
    }
    store.setPhase("idle");
    store.setWorkingMessage(undefined, false);
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    tourGeneration += 1;
    clearScheduledTimers();
    if (liveInterval !== null) {
      clearInterval(liveInterval);
      liveInterval = null;
    }
  };

  // Initialize demo session metadata immediately
  store.setSessionInfo({
    modelId: "claude-sonnet-4-5",
    provider: "anthropic",
    thinkingLevel: "high",
    title: "pi-tui — Interactive Demo",
    demoMode: true,
  });

  if (options.autoStart !== false) {
    runTour();
  }

  return {
    runTour,
    handlePrompt,
    handleCommand,
    startLive,
    stopLive,
    toggleLive,
    runCompaction,
    triggerConfirm,
    triggerError,
    abort,
    dispose,
  };
}
