import { describe, expect, test } from "bun:test";
import { createPeakHold, mixHex, tokenBloomProgress } from "../src/state/motion.ts";
import { createAppStore, extractDiffSummary } from "../src/state/store.ts";

describe("AppStore", () => {
  test("tracks streaming chunks with timestamps and rolling token velocity", () => {
    const store = createAppStore();
    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    store.addUserMessage("Explain springs", 1000);
    store.startAssistantMessage({ model: "claude-sonnet", now: 1050 });
    store.appendAssistantThinking("Considering physics...", 1100);
    expect(store.getState().phase).toBe("thinking");

    store.appendAssistantText("Spring ", 1200);
    store.appendAssistantText("motion feels natural.", 1450);

    const state = store.getState();
    expect(state.phase).toBe("streaming");
    expect(state.metrics.tokensPerSec).toBeGreaterThan(0);
    expect(state.metrics.velocityHistory.length).toBe(2);

    const assistant = state.transcript[1];
    expect(assistant?.kind).toBe("assistant");
    if (assistant?.kind === "assistant") {
      expect(assistant.text).toBe("Spring motion feels natural.");
      expect(assistant.chunks).toEqual([
        { text: "Spring ", at: 1200 },
        { text: "motion feels natural.", at: 1450 },
      ]);
      expect(assistant.thinking).toBe("Considering physics...");
    }

    store.finishAssistantMessage({
      usage: { input: 500, output: 120, cacheRead: 100, cacheWrite: 0, cost: 0.004 },
      now: 1600,
    });
    expect(store.getState().phase).toBe("idle");
    expect(store.getState().metrics.totalTokens).toBe(720);
    expect(store.getState().metrics.cost).toBeCloseTo(0.004);
    expect(notifications).toBeGreaterThan(0);
    unsub();
  });

  test("manages tool lifecycle, diff summary extraction, and expansion toggles", () => {
    const store = createAppStore();

    store.startTool({
      id: "tool-1",
      name: "edit",
      args: {
        path: "src/app.ts",
        oldText: "const a = 1;\nconst b = 2;",
        newText: "const a = 10;\nconst b = 20;\nconst c = 30;",
      },
      now: 2000,
    });
    expect(store.getState().phase).toBe("tool");
    expect(store.getState().activeTools).toHaveLength(1);

    store.updateTool("tool-1", "Applying edit...");
    store.finishTool("tool-1", { output: "Edited src/app.ts", now: 2250 });

    expect(store.getState().activeTools).toHaveLength(0);
    expect(store.getState().phase).toBe("idle");

    const item = store.getState().transcript[0];
    expect(item?.kind).toBe("tool");
    if (item?.kind === "tool") {
      expect(item.tool.status).toBe("done");
      expect(item.tool.argsSummary).toBe("src/app.ts");
      expect(item.tool.diff).toEqual({ added: 3, removed: 2, files: 1 });
      expect(item.tool.expanded).toBe(false);
    }

    store.toggleToolExpanded("tool-1");
    const updatedItem = store.getState().transcript[0];
    expect(updatedItem?.kind).toBe("tool");
    if (updatedItem?.kind === "tool") {
      expect(updatedItem.tool.expanded).toBe(true);
    }

    // Unified diff extraction
    const unified = extractDiffSummary(
      "bash",
      {},
      "--- a/f.ts\n+++ b/f.ts\n@@ -1,2 +1,2 @@\n-old\n+new1\n+new2",
    );
    expect(unified).toEqual({ added: 2, removed: 1, files: 1 });
  });

  test("prunes toasts by TTL and tracks compaction, retry, drawer, and live voice ring buffers", () => {
    const store = createAppStore();

    store.pushToast("Short", "info", 1000, 10_000);
    store.pushToast("Long", "success", 5000, 10_000);
    expect(store.getState().toasts).toHaveLength(2);

    const pruned = store.pruneToasts(11_500);
    expect(pruned).toBe(1);
    expect(store.getState().toasts.map((t) => t.message)).toEqual(["Long"]);

    store.startCompaction({ reason: "threshold", tokensBefore: 160_000, now: 12_000 });
    store.updateCompactionProgress(0.5);
    expect(store.getState().phase).toBe("compacting");
    expect(store.getState().compaction.progress).toBe(0.5);
    store.finishCompaction("Compacted 42 messages", 12_500);
    expect(store.getState().phase).toBe("idle");
    expect(store.getState().transcript.some((item) => item.kind === "compaction")).toBe(true);

    store.toggleDrawer("tools");
    expect(store.getState().drawer).toMatchObject({ open: true, tab: "tools" });
    store.toggleDrawer("tools");
    expect(store.getState().drawer.open).toBe(false);

    store.updateLiveState({ active: true, phase: "listening", muted: false }, 13_000);
    for (let i = 0; i < 80; i++) {
      store.pushLiveLevels(i / 80, 0.25, 13_000 + i * 16);
    }
    expect(store.getState().live.historyInput.length).toBe(64);
    expect(store.getState().live.historyOutput.length).toBe(64);
    expect(store.getState().live.inputPeak).toBeGreaterThan(0.9);

    store.updateLiveState({ muted: true, phase: "muted" }, 15_000);
    store.pushLiveLevels(0.8, 0.4, 15_050);
    expect(store.getState().live.inputLevel).toBe(0);
    expect(store.getState().live.outputLevel).toBe(0.4);
  });
});

describe("motion helpers", () => {
  test("quantizes mixHex, tracks peak hold decay, and computes token bloom progress", () => {
    expect(mixHex("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mixHex("#000000", "#ffffff", 1)).toBe("#ffffff");
    // Quantizing into 2 steps snaps 0.4 -> 0 and 0.6 -> 1
    expect(mixHex("#000000", "#ffffff", 0.4, 2)).toBe("#000000");
    expect(mixHex("#000000", "#ffffff", 0.6, 2)).toBe("#ffffff");

    const meter = createPeakHold({ holdMs: 200, decayPerSec: 1 });
    expect(meter.update(0.9, 16)).toEqual({ level: 0.9, peak: 0.9 });
    // Still within hold window
    expect(meter.update(0.1, 100).peak).toBe(0.9);
    // Past hold window: peak decays
    expect(meter.update(0.1, 250).peak).toBeLessThan(0.9);

    expect(tokenBloomProgress(1000, 1000, 300)).toBe(0);
    expect(tokenBloomProgress(1000, 1150, 300)).toBeGreaterThan(0.5);
    expect(tokenBloomProgress(1000, 1400, 300)).toBe(1);
  });
});
