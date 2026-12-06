import { describe, expect, test } from "bun:test";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import {
  applyLiveVisualizerFrame,
  attachLiveTelemetryBridge,
  parseLiveVisualizerLines,
} from "../src/bridge/live-parser.ts";
import { createAppStore } from "../src/state/store.ts";

describe("parseLiveVisualizerLines", () => {
  test("extracts phase, spectrum energy, transcripts, attachments, and work status", () => {
    const lines = [
      "\x1b[32m● Live · Speaking\x1b[0m  📎 2",
      "\x1b[36m▂▄▆█▇▅▃▁▄▆█▆\x1b[0m",
      "You: Refactor the bridge layer",
      "Agent: Sure, I'll start with ansi-blit.ts.",
      "⠋ Running tests...",
    ];

    const parsed = parseLiveVisualizerLines(lines);
    expect(parsed.phase).toBe("speaking");
    expect(parsed.muted).toBe(false);
    expect(parsed.energy).toBeGreaterThan(0.4);
    expect(parsed.outputLevel).toBeCloseTo(parsed.energy);
    expect(parsed.attachmentCount).toBe(2);
    expect(parsed.workStatus).toBe("Running tests...");
    expect(parsed.transcripts).toEqual([
      { role: "user", text: "Refactor the bridge layer" },
      { role: "assistant", text: "Sure, I'll start with ansi-blit.ts." },
    ]);
  });

  test("handles braille waveforms and muted state", () => {
    const lines = ["Live (Muted)", "⣿⣷⣯⣟⡿⢿⣻⣽", "1 attachment"];
    const parsed = parseLiveVisualizerLines(lines);
    expect(parsed.phase).toBe("muted");
    expect(parsed.muted).toBe(true);
    expect(parsed.energy).toBeGreaterThan(0.8);
    expect(parsed.inputLevel).toBe(0);
    expect(parsed.attachmentCount).toBe(1);
  });

  test("applies parsed frame directly into AppStore", () => {
    const store = createAppStore();
    applyLiveVisualizerFrame(["Live · Listening", "▃▅▇▆▄▃▅▆", "You: Hello Pi"], store, 5000);

    const live = store.getState().live;
    expect(live.active).toBe(true);
    expect(live.phase).toBe("listening");
    expect(live.inputLevel).toBeGreaterThan(0.4);
    expect(live.transcripts).toHaveLength(1);
    expect(live.transcripts[0]?.text).toBe("Hello Pi");
  });
});

describe("attachLiveTelemetryBridge", () => {
  test("forwards live-codex:state and live-codex:levels events into AppStore", () => {
    const events = createEventBus();
    const store = createAppStore();
    const detach = attachLiveTelemetryBridge(events, store);

    events.emit("live-codex:state", {
      active: true,
      phase: "listening",
      muted: false,
      attachmentCount: 3,
      workStatus: "Indexing repo",
      transcript: { role: "user", text: "Check git status", final: true },
      at: 9000,
    });

    events.emit("live-codex:levels", {
      inputLevel: 0.72,
      outputLevel: 0.14,
      at: 9016,
    });

    const live = store.getState().live;
    expect(live.active).toBe(true);
    expect(live.phase).toBe("listening");
    expect(live.attachmentCount).toBe(3);
    expect(live.workStatus).toBe("Indexing repo");
    expect(live.inputLevel).toBeCloseTo(0.72);
    expect(live.outputLevel).toBeCloseTo(0.14);
    expect(live.transcripts[0]?.text).toBe("Check git status");

    detach();

    events.emit("live-codex:levels", { inputLevel: 0.01, outputLevel: 0.99, at: 9100 });
    expect(store.getState().live.outputLevel).toBeCloseTo(0.14);
  });
});
