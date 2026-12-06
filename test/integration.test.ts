import { afterEach, describe, expect, test } from "bun:test";
import type { Component, KeyId } from "@earendil-works/pi-tui";
import { createTestApp } from "tui";
import { createPiRuntimeBridge, type PiRuntimeBridge } from "../src/runtime/session-bridge.ts";
import { CRT_TRANSITION_MS, LIQUID_TRANSITION_MS } from "../src/skins/transitions.ts";
import { WIN95 } from "../src/skins/win95/index.ts";
import type { SkinId } from "../src/state/types.ts";

/** Encode an SGR 1006 mouse sequence (1-based coords). */
function sgrMouse(code: number, x: number, y: number, release = false): string {
  return `\x1b[<${code};${x + 1};${y + 1}${release ? "m" : "M"}`;
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for condition");
}

const activeBridges: PiRuntimeBridge[] = [];

async function mountBridge(
  options: {
    skin?: SkinId;
    demo?: boolean;
    demoAutoStart?: boolean;
    demoTimingScale?: number;
    columns?: number;
    rows?: number;
    userKeybindings?: Record<string, KeyId | KeyId[]>;
  } = {},
) {
  let redraw: (() => void) | null = null;
  const bridge = await createPiRuntimeBridge({
    skin: options.skin ?? "modern",
    demo: options.demo ?? true,
    demoAutoStart: options.demoAutoStart ?? false,
    demoTimingScale: options.demoTimingScale ?? 0.02,
    userKeybindings: options.userKeybindings,
    skipRuntimeBoot: true,
    onRequestRender: () => {
      redraw?.();
    },
  });
  activeBridges.push(bridge);

  const app = createTestApp({
    columns: options.columns ?? 110,
    rows: options.rows ?? 32,
    mouse: true,
    view(frame) {
      bridge.render(frame);
    },
    keys(key) {
      return bridge.handleKey(key);
    },
  });

  redraw = () => {
    app.frame.redraw();
  };

  app.settle();
  return { bridge, app };
}

afterEach(async () => {
  while (activeBridges.length > 0) {
    const bridge = activeBridges.pop();
    if (bridge) {
      await bridge.dispose();
    }
  }
});

describe("End-to-end pitui integration", () => {
  test("live skin switch modern -> win95 (CRT collapse) and win95 -> modern (liquid dissolve) settles cleanly", async () => {
    const { bridge, app } = await mountBridge({ skin: "modern", demoAutoStart: false });

    expect(bridge.getActiveSkin().id).toBe("modern");
    expect(bridge.skinManager.isTransitioning()).toBe(false);
    expect(app.frame.animating).toBe(false);

    // Switch to win95 via Alt+S
    app.press("alt+s");
    app.advance(16);

    expect(bridge.getActiveSkin().id).toBe("win95");
    expect(bridge.skinManager.isTransitioning()).toBe(true);
    expect(bridge.skinManager.transitions.getKind()).toBe("crt-to-win95");
    expect(app.frame.animating).toBe(true);

    // Mid-transition (phosphor collapse / dot flash phase)
    app.advance(Math.round(CRT_TRANSITION_MS * 0.55));
    expect(bridge.skinManager.isTransitioning()).toBe(true);

    // Complete CRT transition into Win95 desktop
    app.advance(CRT_TRANSITION_MS);
    app.settle();
    expect(bridge.skinManager.isTransitioning()).toBe(false);
    expect(app.cell(0, 0).bg).toBe(WIN95.desktopTeal);
    expect(app.screen().join("\n")).toContain("PI.EXE - Coding Agent");

    // Switch back to modern via /skin modern
    bridge.actions.executeCommand("/skin modern");
    app.advance(16);

    expect(bridge.getActiveSkin().id).toBe("modern");
    expect(bridge.skinManager.isTransitioning()).toBe(true);
    expect(bridge.skinManager.transitions.getKind()).toBe("liquid-to-modern");
    expect(app.frame.animating).toBe(true);

    // Mid-dissolve
    app.advance(Math.round(LIQUID_TRANSITION_MS * 0.5));
    expect(bridge.skinManager.isTransitioning()).toBe(true);

    // Complete liquid dissolve into Modern skin and dismiss transient toast -> 0% CPU idle
    app.advance(LIQUID_TRANSITION_MS);
    app.settle();
    expect(bridge.skinManager.isTransitioning()).toBe(false);
    expect(app.screen().join("\n")).toContain("Win95");
    for (const toast of bridge.store.getState().toasts) {
      bridge.actions.dismissToast(toast.id);
    }
    app.settle();
    expect(app.frame.animating).toBe(false);
  });

  test("demo driver runs tour with streaming markdown, parallel tool accordions, diffs, and interactive prompts", async () => {
    const { bridge, app } = await mountBridge({
      skin: "modern",
      demo: true,
      demoAutoStart: true,
      demoTimingScale: 0.015,
    });

    // Wait for tour to complete (all 3 tools + assistant markdown finished)
    await waitFor(() => {
      const state = bridge.store.getState();
      const assistant = state.transcript.find((item) => item.kind === "assistant");
      return (
        assistant?.kind === "assistant" &&
        !assistant.streaming &&
        assistant.text.includes("stepRibbon") &&
        state.metrics.toolCallCount >= 3
      );
    });

    app.settle();
    const screen = app.screen().join("\n");
    expect(screen).toContain("stepRibbon");
    expect(screen).toContain("src/skins/transitions.ts");

    // Verify edit tool recorded a real diff summary
    const editTool = bridge.store
      .getState()
      .transcript.find((item) => item.kind === "tool" && item.tool.name === "edit");
    expect(editTool?.kind === "tool" && editTool.tool.diff !== undefined).toBe(true);
    if (editTool?.kind === "tool" && editTool.tool.diff) {
      expect(editTool.tool.diff.added).toBeGreaterThan(0);
      expect(editTool.tool.diff.removed).toBeGreaterThan(0);
    }

    // Submit an interactive user prompt and verify simulated reply + tool call
    bridge.actions.submitPrompt("Explain spring damping");
    await waitFor(() => {
      const items = bridge.store.getState().transcript;
      const last = items[items.length - 1];
      return (
        last?.kind === "assistant" &&
        !last.streaming &&
        last.text.includes("Explain spring damping")
      );
    });

    app.settle();
    expect(app.screen().join("\n")).toContain("Explain spring damping");
  });

  test("demo driver compaction drops context odometer in Modern and renders Disk Defragmenter in Win95", async () => {
    const { bridge, app } = await mountBridge({
      skin: "win95",
      demo: true,
      demoAutoStart: false,
      demoTimingScale: 0.04,
    });

    bridge.actions.executeCommand("/compact");
    app.advance(32);

    // While compacting in Win95, Disk Defragmenter overlay is visible
    expect(bridge.store.getState().compaction.active).toBe(true);
    expect(app.screen().join("\n")).toContain("Disk Defragmenter");

    await waitFor(() => !bridge.store.getState().compaction.active);
    app.settle();

    // Context tokens dropped significantly after compaction
    expect(bridge.store.getState().metrics.contextTokens).toBeLessThan(30_000);
    const hasCompactionEntry = bridge.store
      .getState()
      .transcript.some((item) => item.kind === "compaction");
    expect(hasCompactionEntry).toBe(true);

    // Also run compaction in Modern skin
    bridge.actions.switchSkin("modern");
    app.advance(LIQUID_TRANSITION_MS + 32);
    app.settle();

    bridge.actions.executeCommand("/compact");
    app.advance(32);
    expect(bridge.store.getState().compaction.active).toBe(true);
    await waitFor(() => !bridge.store.getState().compaction.active);
    app.settle();
    expect(bridge.store.getState().metrics.contextTokens).toBeLessThan(30_000);
  });

  test("demo driver simulated pi-live drives dual-channel waveforms, captions, Clippy, and Voice.exe", async () => {
    const { bridge, app } = await mountBridge({
      skin: "win95",
      demo: true,
      demoAutoStart: false,
      demoTimingScale: 0.05,
    });

    // Toggle simulated pi-live via Ctrl+L
    app.press("ctrl+l");
    await waitFor(() => bridge.store.getState().live.historyInput.length >= 2);
    app.advance(32);

    const liveState = bridge.store.getState().live;
    expect(liveState.active).toBe(true);
    expect(liveState.transcripts.length).toBeGreaterThan(0);
    expect(liveState.inputLevel + liveState.outputLevel).toBeGreaterThan(0);

    // Win95 auto-opens Voice.exe and shows live captions / oscilloscope
    const win95Screen = app.screen().join("\n");
    expect(win95Screen).toContain("Voice.exe");
    expect(win95Screen).toContain("LIVE:");

    // Switch live to Modern while voice is running -> Modern morphs into dual-channel voice surface
    bridge.actions.switchSkin("modern");
    app.settle();
    app.advance(LIQUID_TRANSITION_MS + 100);
    for (let i = 0; i < 16; i++) {
      app.advance(32);
    }
    app.settle();

    const modernScreen = app.screen().join("\n");
    expect(modernScreen).toContain("LISTENING");
    expect(modernScreen).toContain("Space mute");

    // Stop live via Ctrl+L
    app.press("ctrl+l");
    app.settle();
    expect(bridge.store.getState().live.active).toBe(false);
  });

  test("confirmation dialog resolves via Win95 Clippy Approve/Deny and /error triggers shake + retry recovery", async () => {
    const { bridge, app } = await mountBridge({
      skin: "win95",
      demo: true,
      demoAutoStart: false,
      demoTimingScale: 0.03,
    });

    // Trigger /confirm via demo driver
    const confirmPromise = bridge.demo?.triggerConfirm();
    expect(confirmPromise).toBeDefined();
    app.settle();

    const screen = app.screen().join("\n");
    expect(screen).toContain("It looks like you are trying to");
    expect(screen).toContain("Approve");

    // Press 'y' to approve
    app.press("y");
    const approved = await confirmPromise;
    expect(approved).toBe(true);
    expect(bridge.store.getState().dialog).toBeNull();

    // Trigger /error and verify retry state + automatic recovery
    bridge.actions.executeCommand("/error");
    expect(bridge.store.getState().phase).toBe("error");
    app.advance(32);

    await waitFor(() => bridge.store.getState().retry.active);
    app.advance(32);
    await waitFor(
      () => !bridge.store.getState().retry.active && bridge.store.getState().phase === "idle",
    );
    app.settle();
    expect(bridge.store.getState().lastError).toBeUndefined();
  });

  test("keyboard shortcuts (Ctrl+O, Ctrl+K, Escape), mouse drag/click, and bridged pi-tui overlays work across both skins", async () => {
    const { bridge, app } = await mountBridge({
      skin: "modern",
      demo: true,
      demoAutoStart: false,
    });

    // Ctrl+O toggles tool expansion
    expect(bridge.store.getState().toolsExpanded).toBe(false);
    app.press("ctrl+o");
    expect(bridge.store.getState().toolsExpanded).toBe(true);
    app.press("ctrl+o");
    expect(bridge.store.getState().toolsExpanded).toBe(false);

    // Ctrl+K opens command palette with rich commands, Escape closes it
    app.press("ctrl+k");
    app.settle();
    expect(bridge.store.getState().palette.open).toBe(true);
    const paletteLabels = bridge.store
      .getState()
      .palette.items.map((i) => i.label)
      .join(" | ");
    expect(paletteLabels).toContain("Switch Skin");
    expect(paletteLabels).toContain("Toggle Live Voice");
    expect(paletteLabels).toContain("Select Model");
    expect(paletteLabels).toContain("Compact Context");

    app.press("escape");
    app.settle();
    expect(bridge.store.getState().palette.open).toBe(false);

    // Bridged pi-tui overlay renders and captures keyboard input in Modern
    const receivedInputs: string[] = [];
    const customOverlay: Component = {
      render: () => ["=== BRIDGED EXTENSION OVERLAY ===", "Press 'x' to interact"],
      handleInput: (raw) => {
        receivedInputs.push(raw);
      },
      invalidate: () => {},
    };
    const handle = bridge.tui.showOverlay(customOverlay);
    app.settle();
    expect(app.screen().join("\n")).toContain("BRIDGED EXTENSION OVERLAY");

    app.press("x");
    expect(receivedInputs).toContain("x");
    handle.hide();
    app.settle();

    // Click Modern header "Win95" chip to switch skins via mouse
    const win95Chip = app.find("Win95");
    expect(win95Chip).not.toBeNull();
    if (win95Chip) {
      app.click(win95Chip.x + 1, win95Chip.y);
      app.advance(CRT_TRANSITION_MS + 50);
      app.settle();
    }
    expect(bridge.getActiveSkin().id).toBe("win95");

    // Drag PI.EXE titlebar via SGR mouse sequence in Win95
    const titlePos = app.find("PI.EXE - Coding Agent");
    expect(titlePos).not.toBeNull();
    if (titlePos) {
      const startX = titlePos.x;
      const startY = titlePos.y;
      app.input(sgrMouse(0, startX, startY, false));
      app.input(sgrMouse(32, startX + 6, startY + 2, false));
      app.input(sgrMouse(0, startX + 6, startY + 2, true));
      app.settle();

      const movedPos = app.find("PI.EXE - Coding Agent");
      expect(movedPos).not.toBeNull();
      expect(movedPos?.x).toBeGreaterThan(startX);
      expect(movedPos?.y).toBeGreaterThan(startY);
    }

    // Ctrl+K opens Win95 "Run Command..." palette and Escape closes it
    app.press("ctrl+k");
    app.settle();
    expect(bridge.store.getState().palette.open).toBe(true);
    expect(app.screen().join("\n")).toContain("Run Command...");
    app.press("escape");
    app.settle();
    expect(bridge.store.getState().palette.open).toBe(false);

    // Bridged pi-tui overlay renders inside Win95 chrome and receives input
    const win95OverlayHandle = bridge.tui.showOverlay(customOverlay);
    app.settle();
    expect(app.screen().join("\n")).toContain("BRIDGED EXTENSION OVERLAY");
    app.press("z");
    expect(receivedInputs).toContain("z");
    win95OverlayHandle.hide();
    app.settle();
  });

  test("Pi keybindings (Alt+P model selector, Ctrl+N/Ctrl+P navigation, Shift+Tab thinking) and slash autocomplete work across both skins", async () => {
    const { bridge, app } = await mountBridge({
      skin: "modern",
      demo: true,
      demoAutoStart: false,
      userKeybindings: {
        "app.model.select": "alt+p",
        "app.model.cycleForward": [],
        "tui.select.up": ["up", "ctrl+p"],
        "tui.select.down": ["down", "ctrl+n"],
      },
    });

    // Alt+P opens model selector (per Pi keybindings.json), Ctrl+N navigates, Enter selects
    app.input("\x1bp");
    app.settle();
    expect(bridge.store.getState().dialog?.kind).toBe("select");
    expect(bridge.store.getState().dialog?.title).toContain("Select Model");

    app.press("ctrl+n");
    app.press("ctrl+n");
    app.press("enter");
    await waitFor(() => bridge.store.getState().modelId === "gpt-5.4");
    app.settle();
    expect(bridge.store.getState().dialog).toBeNull();
    expect(bridge.store.getState().modelId).toBe("gpt-5.4");
    expect(bridge.store.getState().provider).toBe("openai");

    // Shift+Tab cycles thinking level like Pi
    const initialThinking = bridge.store.getState().thinkingLevel;
    app.input("\x1b[Z");
    app.settle();
    expect(bridge.store.getState().thinkingLevel).not.toBe(initialThinking);

    // Typing "/" opens slash command autocomplete in Modern
    app.input("/mo");
    await waitFor(() => bridge.store.getState().autocomplete.open);
    app.settle();
    expect(bridge.store.getState().autocomplete.items[0]?.label).toBe("model");
    expect(app.screen().join("\n")).toContain("/model");

    // Tab completes "/model " and immediately shows model argument completions
    app.press("tab");
    await waitFor(
      () =>
        bridge.store.getState().editorText === "/model " &&
        bridge.store.getState().autocomplete.open &&
        bridge.store.getState().autocomplete.items.some((item) => item.label === "claude-opus-4-5"),
    );
    app.settle();

    // Escape dismisses autocomplete without clearing composer text
    app.press("escape");
    app.settle();
    expect(bridge.store.getState().autocomplete.open).toBe(false);
    expect(bridge.store.getState().editorText).toBe("/model ");

    // Clear composer, type "/sk", and press Enter to execute /skin directly (switching to Win95)
    app.press("ctrl+c");
    app.input("/sk");
    await waitFor(() => bridge.store.getState().autocomplete.open);
    app.settle();
    expect(bridge.store.getState().autocomplete.items[0]?.label).toBe("skin");
    app.press("enter");
    app.advance(CRT_TRANSITION_MS + 50);
    app.settle();
    expect(bridge.getActiveSkin().id).toBe("win95");

    // Slash autocomplete also renders in Win95 PI.EXE dropdown
    app.input("/dr");
    await waitFor(() => bridge.store.getState().autocomplete.open);
    app.settle();
    expect(app.screen().join("\n")).toContain("/drawer");
    app.press("escape");
    app.settle();
    expect(bridge.store.getState().autocomplete.open).toBe(false);
  });

  test("readline prompt traversal (Alt+B/F/Backspace/D, Ctrl+A/E/B/F/U/K/W/Y/T/-/P/N) works in Modern and Win95", async () => {
    const { app, bridge } = await mountBridge({
      skin: "modern",
      userKeybindings: {
        "app.model.cycleForward": [],
        "tui.editor.cursorUp": ["up", "ctrl+p"],
        "tui.editor.cursorDown": ["down", "ctrl+n"],
      },
    });
    app.settle();

    // Type "alpha beta gamma", jump back with Alt+B, forward with Alt+F
    app.input("alpha beta gamma");
    expect(bridge.store.getState().editorText).toBe("alpha beta gamma");
    expect(bridge.store.getState().editorCursor).toBe(16);

    app.press("alt+b");
    expect(bridge.store.getState().editorCursor).toBe(11);
    app.press("alt+b");
    expect(bridge.store.getState().editorCursor).toBe(6);
    app.press("alt+f");
    expect(bridge.store.getState().editorCursor).toBe(10);

    // Ctrl+B / Ctrl+F step one char left/right (not hijacked by Modern drawer toggle while editing)
    app.press("ctrl+b");
    expect(bridge.store.getState().editorCursor).toBe(9);
    expect(bridge.store.getState().drawer.open).toBe(false);
    app.press("ctrl+f");
    expect(bridge.store.getState().editorCursor).toBe(10);

    // Ctrl+K kills to end of line instead of opening palette when composer has text; Ctrl+Y yanks it back
    app.press("ctrl+k");
    expect(bridge.store.getState().palette.open).toBe(false);
    expect(bridge.store.getState().editorText).toBe("alpha beta");
    app.press("ctrl+y");
    expect(bridge.store.getState().editorText).toBe("alpha beta gamma");

    // Alt+D kills forward word; Alt+Backspace deletes previous word; Ctrl+U kills to line start; Ctrl+- undoes
    app.press("ctrl+a");
    expect(bridge.store.getState().editorCursor).toBe(0);
    app.press("alt+d");
    expect(bridge.store.getState().editorText).toBe(" beta gamma");
    app.press("ctrl+-");
    expect(bridge.store.getState().editorText).toBe("alpha beta gamma");
    app.press("ctrl+e");
    app.press("alt+backspace");
    expect(bridge.store.getState().editorText).toBe("alpha beta ");
    app.press("ctrl+u");
    expect(bridge.store.getState().editorText).toBe("");
    app.press("ctrl+-");
    expect(bridge.store.getState().editorText).toBe("alpha beta ");

    // Submit prompts to seed history, then verify Up/Down & Ctrl+P/Ctrl+N history navigation
    app.press("enter");
    expect(bridge.store.getState().editorText).toBe("");
    app.input("second prompt");
    app.press("enter");

    app.input("draft");
    app.press("ctrl+p");
    expect(bridge.store.getState().editorText).toBe("second prompt");
    app.press("ctrl+p");
    expect(bridge.store.getState().editorText).toBe("alpha beta");
    app.press("ctrl+n");
    expect(bridge.store.getState().editorText).toBe("second prompt");
    app.press("ctrl+n");
    expect(bridge.store.getState().editorText).toBe("draft");

    // Verify full readline traversal works identically inside Win95 PI.EXE
    bridge.actions.switchSkin("win95");
    app.advance(CRT_TRANSITION_MS + 50);
    app.settle();
    app.press("ctrl+u");
    app.input("hello world");
    app.press("alt+b");
    expect(bridge.store.getState().editorCursor).toBe(6);
    app.press("ctrl+w");
    expect(bridge.store.getState().editorText).toBe("world");
    app.press("ctrl+e");
    app.press("ctrl+y");
    expect(bridge.store.getState().editorText).toBe("worldhello ");
  });
});
