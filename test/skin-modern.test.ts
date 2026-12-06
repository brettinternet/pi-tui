import { describe, expect, test } from "bun:test";
import type { Component } from "@earendil-works/pi-tui";
import { createTestApp } from "tui";
import { createModernSkin } from "../src/skins/modern/index.ts";
import { createAppStore } from "../src/state/store.ts";
import type { DrawerTab, SkinActions, SkinId } from "../src/state/types.ts";

function createHarness(options: { columns?: number; rows?: number } = {}) {
  const store = createAppStore({
    modelId: "claude-sonnet-4",
    provider: "anthropic",
    thinkingLevel: "high",
    cwd: "/workspace/pi-tui",
    gitBranch: "pt-3-modern",
  });
  const skin = createModernSkin();

  const calls = {
    submitted: [] as string[],
    aborted: 0,
    switchedSkins: [] as SkinId[],
    forwardedInputs: [] as string[],
    liveMutes: 0,
    liveStops: 0,
    executedCommands: [] as string[],
  };

  const actions: SkinActions = {
    submitPrompt(text) {
      calls.submitted.push(text);
      store.addUserMessage(text);
    },
    abort() {
      calls.aborted += 1;
      store.setPhase("idle");
    },
    switchSkin(next: SkinId) {
      calls.switchedSkins.push(next);
      store.setSkin(next);
    },
    toggleDrawer(tab?: DrawerTab) {
      store.toggleDrawer(tab);
    },
    openPalette(initialQuery?: string) {
      store.openPalette(store.getState().palette.items, initialQuery ?? "");
    },
    closePalette() {
      store.closePalette();
    },
    executeCommand(cmd: string) {
      calls.executedCommands.push(cmd);
    },
    toggleToolsExpanded() {
      store.setToolsExpanded(!store.getState().toolsExpanded);
    },
    toggleToolExpanded(toolId: string) {
      store.toggleToolExpanded(toolId);
    },
    toggleThinkingExpanded(itemId: string) {
      store.toggleThinkingExpanded(itemId);
    },
    setEditorText(text: string) {
      store.setEditorText(text);
    },
    resolveDialog(value: unknown) {
      const dialog = store.getState().dialog;
      if (dialog) {
        (dialog.resolve as (v: unknown) => void)(value);
        store.setDialog(null);
      }
    },
    dismissToast(id: string) {
      store.dismissToast(id);
    },
    toggleLiveMute() {
      calls.liveMutes += 1;
      store.updateLiveState({ muted: !store.getState().live.muted });
    },
    stopLive() {
      calls.liveStops += 1;
      store.updateLiveState({ active: false });
    },
    forwardInputToPi(raw: string) {
      calls.forwardedInputs.push(raw);
    },
    forwardMouseToPi() {
      // no-op in unit tests
    },
    quit() {
      // no-op
    },
  };

  const app = createTestApp({
    columns: options.columns ?? 100,
    rows: options.rows ?? 30,
    mouse: true,
    view: (frame) => {
      skin.render({ frame, state: store.getState(), actions });
    },
    keys: (key) => skin.handleKey(key, store.getState(), actions),
  });

  store.subscribe(() => {
    app.frame.redraw();
    app.settle();
  });

  return { store, skin, actions, calls, app };
}

describe("Modern Kinetic Craft skin", () => {
  test("renders welcome screen cleanly and stops animating at rest (0% CPU)", () => {
    const { app } = createHarness({ columns: 100, rows: 30 });
    app.settle();

    const screen = app.screen().join("\n");
    expect(screen).toContain("claude-sonnet-4");
    expect(screen).toContain("pi");
    expect(screen).toContain("Palette");
    expect(screen).toContain("Win95");
    expect(screen).toContain("Inspector");

    // Idle welcome screen must not request animation frames
    expect(app.frame.animating).toBe(false);
  });

  test("renders streaming markdown with token bloom, breathing cursor, and clickable code Copy pill", () => {
    const { store, app } = createHarness({ columns: 100, rows: 30 });
    store.addUserMessage("Show me a TypeScript helper");
    store.startAssistantMessage({ id: "a1" });
    store.appendAssistantText("Here is a helper:\n\n```ts\nconst answer = 42;\n```\n\nAll set.");

    app.settle();
    // While streaming, breathing cursor and aurora ribbon keep animating
    expect(app.frame.animating).toBe(true);
    let screen = app.screen().join("\n");
    expect(screen).toContain("Here is a helper:");
    expect(screen).toContain("const answer = 42;");
    expect(screen).toContain("Copy");
    expect(screen).toContain("▍");

    // Click the Copy pill
    const copyPos = app.find("Copy");
    expect(copyPos).not.toBeNull();
    if (copyPos) {
      app.click(copyPos.x + 1, copyPos.y);
      app.settle();
    }
    expect(app.copied()).toEqual(["const answer = 42;"]);
    expect(app.screen().join("\n")).toContain("Copied");

    // Finish streaming and advance past bloom + ribbon dissolve + copied feedback
    store.finishAssistantMessage({
      usage: { input: 1200, output: 300, cacheRead: 0, cacheWrite: 0, cost: 0.012 },
    });
    for (let i = 0; i < 120; i++) {
      app.advance(25);
    }

    screen = app.screen().join("\n");
    expect(screen).not.toContain("▍");
    // Once bloom, ribbon dissolve, odometer, and copied badge settle -> 0% CPU
    expect(app.frame.animating).toBe(false);
  });

  test("spring-accordion tool cards expand smoothly with Ctrl+O and show edit diff micro-bar", () => {
    const { store, app } = createHarness({ columns: 100, rows: 30 });
    store.startTool({
      id: "t1",
      name: "edit",
      args: { path: "src/skins/modern/theme.ts" },
    });
    app.settle();
    expect(app.frame.animating).toBe(true);
    expect(app.screen().join("\n")).toContain("edit");

    store.finishTool("t1", {
      output: "Line 1 updated\nLine 2 updated\nLine 3 updated\nLine 4 updated",
      diff: { added: 12, removed: 4, files: 1 },
    });
    app.settle();

    let screen = app.screen().join("\n");
    expect(screen).toContain("+12");
    expect(screen).toContain("-4");
    expect(screen).not.toContain("Line 1 updated");

    // Toggle expansion via Ctrl+O -> spring animates open
    app.press("ctrl+o");
    for (let i = 0; i < 40; i++) {
      app.advance(16);
    }
    screen = app.screen().join("\n");
    expect(screen).toContain("Line 1 updated");
    expect(screen).toContain("Line 4 updated");
  });

  test("aurora ribbon animates across phases and dissolves to static hairline at rest", () => {
    const { store, app } = createHarness({ columns: 90, rows: 26 });

    for (const phase of ["thinking", "streaming", "tool", "compacting", "error"] as const) {
      store.setPhase(phase);
      if (phase === "compacting") {
        store.startCompaction({ reason: "limit", tokensBefore: 150_000 });
        store.updateCompactionProgress(0.6);
      }
      app.advance(32);
      expect(app.frame.animating).toBe(true);
    }

    // Return to idle and let dissolve finish
    store.finishCompaction();
    store.setPhase("idle");
    for (let i = 0; i < 60; i++) {
      app.advance(16);
    }

    // Ribbon row is row index rows - 3 (1 header, body, 1 ribbon, 1 composer, 1 footer)
    const ribbonLine = app.screen()[23] ?? "";
    expect(ribbonLine).toContain("────");
    expect(app.frame.animating).toBe(false);
  });

  test("morphs composer into dual-channel voice wave when pi-live is active and handles mute/stop", () => {
    const { store, calls, app } = createHarness({ columns: 100, rows: 30 });

    store.updateLiveState({ active: true, phase: "listening", muted: false });
    store.pushLiveLevels(0.75, 0.45);
    store.addLiveTranscript({ role: "user", text: "Hello from live voice", final: false });

    for (let i = 0; i < 30; i++) {
      app.advance(16);
    }

    const screen = app.screen().join("\n");
    expect(screen).toContain("LISTENING");
    expect(screen).toContain("Hello from live voice");
    expect(app.frame.animating).toBe(true);

    // Space toggles mute
    app.press("space");
    app.advance(250);
    expect(calls.liveMutes).toBe(1);
    expect(app.screen().join("\n")).toContain("MUTED");

    // Esc stops live voice and morphs back to composer
    app.press("escape");
    expect(calls.liveStops).toBe(1);
    for (let i = 0; i < 60; i++) {
      app.advance(16);
    }
    expect(app.frame.animating).toBe(false);
  });

  test("supports spring-sliding inspector drawer and clickable tabs", () => {
    const { store, app } = createHarness({ columns: 110, rows: 30 });
    store.updateMetrics({
      inputTokens: 12_000,
      outputTokens: 3_500,
      totalTokens: 15_500,
      contextTokens: 15_500,
      contextWindow: 100_000,
      cost: 0.08,
      tokensPerSec: 42,
      velocityHistory: [10, 22, 35, 42, 38],
    });

    app.press("alt+i");
    for (let i = 0; i < 40; i++) {
      app.advance(16);
    }

    let screen = app.screen().join("\n");
    expect(screen).toContain("Session");
    expect(screen).toContain("Context");
    expect(screen).toContain("Diff");

    // Click Context tab
    const ctxTab = app.find("Context");
    expect(ctxTab).not.toBeNull();
    if (ctxTab) {
      app.click(ctxTab.x + 1, ctxTab.y);
      app.settle();
    }
    screen = app.screen().join("\n");
    expect(screen).toContain("16%");
    expect(screen).toContain("15.5k");
  });

  test("supports gliding command palette filtering and execution", () => {
    const { store, app } = createHarness({ columns: 100, rows: 30 });
    let ranAction = "";
    store.setPalette({
      items: [
        {
          id: "switch-win95",
          label: "Switch to Pi 95 Skin",
          category: "Skin",
          shortcut: "F9",
          action: () => {
            ranAction = "win95";
          },
        },
        {
          id: "toggle-drawer",
          label: "Toggle Inspector Drawer",
          category: "View",
          shortcut: "Alt+I",
          action: () => {
            ranAction = "drawer";
          },
        },
      ],
    });

    app.press("ctrl+k");
    app.settle();
    expect(app.screen().join("\n")).toContain("Command Palette");

    app.type("Inspector");
    app.advance(64);
    expect(app.screen().join("\n")).toContain("Toggle Inspector Drawer");

    app.press("enter");
    app.settle();
    expect(ranAction).toBe("drawer");
    expect(store.getState().palette.open).toBe(false);
  });

  test("renders rolling footer odometer, spring toasts, bridged dialogs, overlays, and widgets", () => {
    const { store, calls, app } = createHarness({ columns: 100, rows: 30 });

    store.pushToast("Saved workspace", "success", 4000);
    store.setWidget({
      key: "banner",
      placement: "aboveEditor",
      lines: ["\x1b[36mExtension widget active\x1b[0m"],
    });
    store.setStatus("git", "clean");
    for (let i = 0; i < 25; i++) {
      app.advance(16);
    }

    const screen = app.screen().join("\n");
    expect(screen).toContain("Saved workspace");
    expect(screen).toContain("Extension widget active");
    expect(screen).toContain("clean");

    // Bridged overlay with ANSI rendering + keyboard forwarding
    const fakeOverlay: Component = {
      render: () => ["\x1b[1mBridged Overlay Title\x1b[0m", "Press x to test"],
      invalidate: () => {},
    };
    store.addOverlay({
      id: "ov-1",
      component: fakeOverlay,
      hidden: false,
      nonCapturing: false,
      focusOrder: 1,
    });
    app.settle();
    expect(app.screen().join("\n")).toContain("Bridged Overlay Title");

    app.press("x");
    expect(calls.forwardedInputs).toEqual(["x"]);

    // Bridged confirm dialog
    store.removeOverlay("ov-1");
    let resolved: boolean | undefined;
    store.setDialog({
      kind: "confirm",
      id: "dlg-1",
      title: "Delete file?",
      message: "Proceed with removal?",
      selectedButton: "confirm",
      resolve: (v) => {
        resolved = v;
      },
    });
    app.settle();
    expect(app.screen().join("\n")).toContain("Delete file?");
    app.press("enter");
    expect(resolved).toBe(true);
  });

  test("renders cleanly across narrow (80x24) and wide (140x42) terminal sizes without throwing", () => {
    const { store, app } = createHarness({ columns: 80, rows: 24 });
    store.addUserMessage("Compare narrow and wide layouts");
    store.startAssistantMessage({ id: "a-resize" });
    store.appendAssistantText("Responsive layout check with **bold** and `inline code`.");
    store.finishAssistantMessage();
    store.toggleDrawer("session");

    for (let i = 0; i < 30; i++) {
      app.advance(16);
    }
    expect(app.screen().length).toBe(24);
    expect(app.screen().join("\n")).toContain("Responsive layout check");

    app.resize(140, 42);
    app.settle();
    expect(app.screen().length).toBe(42);
    expect(app.screen().join("\n")).toContain("Responsive layout check");
  });
});
