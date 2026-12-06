import { describe, expect, test } from "bun:test";
import { basename } from "node:path";
import type { Component } from "@earendil-works/pi-tui";
import { createTestApp } from "tui";
import { getClippySprite } from "../src/assets/clippy-sprites.ts";
import { createWin95Skin, WIN95 } from "../src/skins/win95/index.ts";
import { AppStore } from "../src/state/store.ts";
import type { SkinActions } from "../src/state/types.ts";

interface ActionSpy {
  actions: SkinActions;
  submitted: string[];
  commands: string[];
  switchedSkins: string[];
  resolvedDialogs: unknown[];
  forwardedInput: string[];
  mutedCalls: number;
  stoppedLiveCalls: number;
  startedLiveCalls: number;
  toggledClippy: number;
  quitCalls: number;
}

function createActionSpy(store: AppStore): ActionSpy {
  const spy: ActionSpy = {
    submitted: [],
    commands: [],
    switchedSkins: [],
    resolvedDialogs: [],
    forwardedInput: [],
    mutedCalls: 0,
    stoppedLiveCalls: 0,
    startedLiveCalls: 0,
    toggledClippy: 0,
    quitCalls: 0,
    actions: {
      submitPrompt(prompt) {
        spy.submitted.push(prompt);
        store.addUserMessage(prompt);
      },
      abort() {
        store.setPhase("idle");
      },
      switchSkin(skin) {
        spy.switchedSkins.push(skin);
        store.setSkin(skin);
      },
      toggleDrawer() {},
      openPalette() {
        store.openPalette();
      },
      closePalette() {
        store.closePalette();
      },
      executeCommand(cmd) {
        spy.commands.push(cmd);
      },
      toggleToolsExpanded() {
        store.setToolsExpanded(!store.getState().toolsExpanded);
      },
      toggleToolExpanded(id) {
        store.toggleToolExpanded(id);
      },
      toggleThinkingExpanded(id) {
        store.toggleThinkingExpanded(id);
      },
      setEditorText(t) {
        store.setEditorText(t);
      },
      resolveDialog(value) {
        spy.resolvedDialogs.push(value);
        store.setDialog(null);
      },
      dismissToast(id) {
        store.dismissToast(id);
      },
      toggleLiveMute() {
        spy.mutedCalls += 1;
        store.updateLiveState({ muted: !store.getState().live.muted });
      },
      stopLive() {
        spy.stoppedLiveCalls += 1;
        store.updateLiveState({ active: false, phase: "inactive" });
      },
      startLive() {
        spy.startedLiveCalls += 1;
        store.updateLiveState({ active: true, phase: "listening" });
      },
      toggleClippy() {
        spy.toggledClippy += 1;
        store.setClippy({ visible: !store.getState().clippyVisible });
      },
      forwardInputToPi(raw) {
        spy.forwardedInput.push(raw);
      },
      forwardMouseToPi() {},
      quit() {
        spy.quitCalls += 1;
      },
    },
  };
  return spy;
}

/** Encode an SGR 1006 mouse sequence (1-based coords in terminal protocol). */
function sgrMouse(code: number, x: number, y: number, release = false): string {
  return `\x1b[<${code};${x + 1};${y + 1}${release ? "m" : "M"}`;
}

function mountWin95(store: AppStore, columns = 110, rows = 32) {
  const skin = createWin95Skin();
  const spy = createActionSpy(store);
  skin.onActivate?.(store.getState());

  const app = createTestApp({
    columns,
    rows,
    mouse: true,
    view(frame) {
      skin.render({ frame, state: store.getState(), actions: spy.actions });
    },
    keys(key) {
      return skin.handleKey(key, store.getState(), spy.actions);
    },
  });

  app.settle();
  return { app, skin, spy };
}

describe("Pi 95 Win95 skin", () => {
  test("renders teal desktop, desktop icons, PI.EXE window, and Taskbar with Start button", () => {
    const store = new AppStore({ skin: "win95", modelId: "claude-sonnet" });
    const { app } = mountWin95(store);

    // Top-left cell is teal desktop (#008080)
    expect(app.cell(0, 0).bg).toBe(WIN95.desktopTeal);

    const lines = app.screen().join("\n");
    expect(lines).toContain(basename(store.getState().cwd));
    expect(lines).toContain("Voice.exe");
    expect(lines).toContain("PI.EXE - Coding Agent");
    expect(lines).toContain("Start");
  });

  test("toggles Start Menu via clicking Start button and activates menu items", () => {
    const store = new AppStore({ skin: "win95" });
    const { app, spy } = mountWin95(store);

    const startPos = app.find("⊞ Start");
    expect(startPos).not.toBeNull();
    if (!startPos) {
      return;
    }

    // Open Start Menu
    app.click(startPos.x, startPos.y);
    app.settle();
    const menuText = app.screen().join("\n");
    expect(menuText).toContain("Select Model...");
    expect(menuText).toContain("TaskMgr.exe");
    expect(menuText).toContain("Switch to Modern Skin");

    // Click "Switch to Modern Skin"
    const modernPos = app.find("Switch to Modern Skin");
    expect(modernPos).not.toBeNull();
    if (!modernPos) {
      return;
    }
    app.click(modernPos.x, modernPos.y);
    app.settle();

    expect(spy.switchedSkins).toEqual(["modern"]);
    // Menu closes after activation
    expect(app.find("Select Model...")).toBeNull();
  });

  test("supports mouse titlebar dragging and window z-ordering", () => {
    const store = new AppStore({ skin: "win95" });
    const { app } = mountWin95(store);

    // Open TaskMgr.exe via Start Menu so we have 2 windows
    app.press("f10");
    app.settle();
    const tmItem = app.find("TaskMgr.exe");
    expect(tmItem).not.toBeNull();
    if (!tmItem) {
      return;
    }
    app.click(tmItem.x, tmItem.y);
    app.settle();

    const tmTitleBefore = app.find("TaskMgr.exe - Performance");
    expect(tmTitleBefore).not.toBeNull();
    if (!tmTitleBefore) {
      return;
    }

    // Drag TaskMgr.exe titlebar 8 columns right and 2 rows down
    const startX = tmTitleBefore.x + 2;
    const startY = tmTitleBefore.y;
    const destX = startX + 8;
    const destY = startY + 2;

    app.input(sgrMouse(0, startX, startY, false));
    app.input(sgrMouse(32, destX, destY, false));
    app.input(sgrMouse(0, destX, destY, true));
    app.settle();

    const tmTitleAfter = app.find("TaskMgr.exe - Performance");
    expect(tmTitleAfter).not.toBeNull();
    expect(tmTitleAfter?.x).toBe(tmTitleBefore.x + 8);
    expect(tmTitleAfter?.y).toBe(tmTitleBefore.y + 2);

    // Clicking PI.EXE titlebar brings PI.EXE back to front (active blue titlebar)
    const piTitle = app.find("PI.EXE - Coding Agent");
    expect(piTitle).not.toBeNull();
    if (!piTitle) {
      return;
    }
    app.click(piTitle.x + 1, piTitle.y);
    app.settle();
    expect(app.cell(piTitle.x, piTitle.y).bg).toBe(WIN95.titleActiveStart);
  });

  test("minimizes and restores PI.EXE with wireframe zoom animation", () => {
    const store = new AppStore({ skin: "win95" });
    const { app } = mountWin95(store);

    const piTitle = app.find("PI.EXE - Coding Agent");
    expect(piTitle).not.toBeNull();
    if (!piTitle) {
      return;
    }

    // Find minimize button `_` on PI.EXE titlebar row
    const titleRow = app.screen()[piTitle.y] ?? "";
    const minX = titleRow.indexOf("[_]");
    expect(minX).toBeGreaterThan(0);

    app.click(minX + 1, piTitle.y);
    app.advance(60); // mid-zoom wireframe frame
    app.settle();

    // Window content is minimized
    expect(app.find("PI.EXE - Coding Agent")).toBeNull();

    // Finish zoom animation and restore via Taskbar button
    app.advance(200);
    const tbBtn = app.find("PI.EXE");
    expect(tbBtn).not.toBeNull();
    if (!tbBtn) {
      return;
    }
    app.click(tbBtn.x + 1, tbBtn.y);
    app.advance(200);
    app.settle();

    expect(app.find("PI.EXE - Coding Agent")).not.toBeNull();
  });

  test("Clippy transitions across idle, thinking, tool, live-speaking, confirm, and error states", () => {
    const store = new AppStore({ skin: "win95", clippyVisible: true });
    const { app, spy } = mountWin95(store);

    // Advance past 750ms entrance animation
    app.advance(900);
    expect(app.screen().join("\n")).toContain("It looks like you're writing");

    // Thinking state
    store.setPhase("thinking");
    store.setWorkingMessage("Analyzing architecture...");
    app.advance(200);
    expect(app.screen().join("\n")).toContain("Analyzing architecture");

    // Bash tool state (hard hat + sparks)
    store.startTool({ id: "t1", name: "bash", args: { command: "bun test" } });
    app.advance(200);
    expect(app.screen().join("\n")).toContain("Hard hat on!");

    // End tool -> pi-live speaking with live transcript caption in pale-yellow bubble
    store.finishTool("t1", { output: "ok", isError: false });
    store.updateLiveState({ active: true, phase: "speaking" });
    store.pushLiveLevels(0.1, 0.85);
    store.addLiveTranscript({ role: "assistant", text: "Hello from Pi Live!", final: true });
    app.advance(200);
    const liveScreen = app.screen().join("\n");
    expect(liveScreen).toContain("Hello from Pi Live!");

    const captionPos = app.find("Pi: Hello from Pi Live!");
    expect(captionPos).not.toBeNull();
    if (captionPos) {
      expect(app.cell(captionPos.x, captionPos.y).bg).toBe(WIN95.bubbleBg);
    }

    // Confirmation dialog -> Clippy shows "It looks like you are trying to..." + Approve/Deny
    store.setDialog({
      kind: "confirm",
      id: "dlg-1",
      title: "Delete file",
      message: "delete temp.log",
      selectedButton: "confirm",
      resolve: () => {},
    });
    app.advance(300);
    const confirmScreen = app.screen().join("\n");
    expect(confirmScreen).toContain("It looks like you are trying to");
    const approvePos = app.find("Approve");
    expect(approvePos).not.toBeNull();
    if (approvePos) {
      app.click(approvePos.x + 1, approvePos.y);
      app.settle();
    }
    expect(spy.resolvedDialogs).toEqual([true]);

    // Error state -> Mini-BSOD flash + Clippy error quip
    store.setError("Network timeout", Date.now());
    app.advance(100);
    const errScreen = app.screen().join("\n");
    expect(errScreen).toContain("FATAL EXCEPTION 0E");
    expect(errScreen).toContain("Network timeout");

    // Verify all sprite poses build cleanly
    const poses = [
      "entrance",
      "idle",
      "thinking",
      "search",
      "write",
      "bash",
      "listening",
      "speaking",
      "confirm",
      "error",
    ] as const;
    for (const pose of poses) {
      const sprite = getClippySprite({ pose, tick: 1, eyeDir: "left", amplitude: 0.7 });
      expect(sprite.columns).toBe(9);
      expect(sprite.rows).toBe(7);
    }
  });

  test("Voice.exe auto-opens on pi-live active, renders oscilloscope + VU meters, and handles MUTE button", () => {
    const store = new AppStore({ skin: "win95" });
    const { app, spy } = mountWin95(store);

    expect(app.find("Voice.exe - Pi Live")).toBeNull();

    store.updateLiveState({
      active: true,
      phase: "listening",
    });
    store.pushLiveLevels(0.75, 0.4);
    store.addLiveTranscript({ role: "user", text: "Run the test suite", final: true });
    app.advance(120);

    const screen = app.screen().join("\n");
    expect(screen).toContain("Voice.exe - Pi Live");
    expect(screen).toContain("LIVE: LISTENING");
    expect(screen).toContain("IN ");
    expect(screen).toContain("OUT");
    expect(screen).toContain("Run the test suite");

    const mutePos = app.find("MUTE");
    expect(mutePos).not.toBeNull();
    if (mutePos) {
      app.click(mutePos.x, mutePos.y);
      app.settle();
    }
    expect(spy.mutedCalls).toBe(1);
    expect(store.getState().live.muted).toBe(true);
  });

  test("TaskMgr.exe renders performance graph and active tools list", () => {
    const store = new AppStore({ skin: "win95" });
    store.startAssistantMessage();
    store.appendAssistantText("Streaming lots of tokens right now for velocity!");
    store.startTool({ id: "tool-99", name: "grep", args: { pattern: "createWin95Skin" } });
    store.updateMetrics({ contextTokens: 45_000, contextWindow: 200_000 });

    const { app } = mountWin95(store);

    // Open TaskMgr.exe from Start Menu
    app.press("f10");
    app.settle();
    const tm = app.find("TaskMgr.exe");
    expect(tm).not.toBeNull();
    if (tm) {
      app.click(tm.x, tm.y);
      app.settle();
    }

    const screen = app.screen().join("\n");
    expect(screen).toContain("TaskMgr.exe - Performance");
    expect(screen).toContain("Token Velocity:");
    expect(screen).toContain("Active Processes (1):");
    expect(screen).toContain("grep");
  });

  test("renders Flying Files overlay on long tools and Disk Defragmenter during compaction", () => {
    const store = new AppStore({ skin: "win95" });
    // Start a tool whose startedAt is 3 seconds ago
    store.startTool({
      id: "slow-1",
      name: "bash",
      args: { command: "bun run build" },
      now: Date.now() - 3000,
    });
    const { app } = mountWin95(store);

    expect(app.screen().join("\n")).toContain("Running bash...");

    // Now start compaction -> Disk Defragmenter takes over
    store.startCompaction({ reason: "manual" });
    store.updateCompactionProgress(0.45);
    app.advance(100);
    const defragScreen = app.screen().join("\n");
    expect(defragScreen).toContain("Disk Defragmenter - Context Compaction");
    expect(defragScreen).toContain("45% complete");
  });

  test("wraps bridged Pi extension overlays in Win95 chrome and forwards keyboard input", () => {
    const store = new AppStore({ skin: "win95" });
    const fakeOverlay: Component = {
      render: () => ["Select a Pi Model:", "  > claude-sonnet-4", "    gpt-5"],
      invalidate: () => {},
    };
    store.addOverlay({
      id: "ext-model-picker",
      component: fakeOverlay,
      hidden: false,
      nonCapturing: false,
      focusOrder: 1,
    });

    const { app, spy } = mountWin95(store);
    const screen = app.screen().join("\n");
    expect(screen).toContain("Pi Extension Dialog");
    expect(screen).toContain("claude-sonnet-4");

    app.press("down");
    app.press("enter");
    expect(spy.forwardedInput).toEqual(["\x1b[B", "\r"]);
  });

  test("clicking CWD desktop icon opens Explorer.exe to browse & insert @file; Sessions runs /resume", () => {
    const cwd = process.cwd();
    const cwdName = basename(cwd);
    const store = new AppStore({ skin: "win95", cwd, clippyVisible: false });
    const { app, spy } = mountWin95(store);

    // 1. Clicking the CWD folder icon opens Explorer.exe
    const cwdPos = app.find(cwdName);
    expect(cwdPos).not.toBeNull();
    if (cwdPos) {
      app.click(cwdPos.x, cwdPos.y);
      app.settle();
    }
    const explorerScreen = app.screen().join("\n");
    expect(explorerScreen).toContain(`${cwdName} - Explorer`);
    expect(explorerScreen).toContain("src/");

    // Click into src/ directory, then click cli.ts to insert @src/cli.ts into PI.EXE
    const srcPos = app.find("src/");
    expect(srcPos).not.toBeNull();
    if (srcPos) {
      app.click(srcPos.x, srcPos.y);
      app.settle();
    }
    expect(app.screen().join("\n")).toContain("src - Explorer");

    const cliPos = app.find("cli.ts");
    expect(cliPos).not.toBeNull();
    if (cliPos) {
      app.click(cliPos.x, cliPos.y);
      app.settle();
    }
    expect(store.getState().editorText).toContain("@src/cli.ts ");

    // 2. Clicking Sessions desktop icon executes /resume immediately
    const sessionsPos = app.find("Sessions");
    expect(sessionsPos).not.toBeNull();
    if (sessionsPos) {
      app.click(sessionsPos.x, sessionsPos.y);
      app.settle();
    }
    expect(spy.commands).toContain("/resume");
  });

  test("clicking Clippy toggles interactive quick-action menu without blocking drag", () => {
    const store = new AppStore({ skin: "win95", clippyVisible: true });
    const { app, spy } = mountWin95(store);
    app.advance(900);
    app.settle();

    // Find Clippy's body sprite on the right side of the desktop
    const clippyPos = app.find("▌ █");
    expect(clippyPos).not.toBeNull();
    if (clippyPos) {
      app.click(clippyPos.x, clippyPos.y);
      app.settle();
    }

    const menuScreen = app.screen().join("\n");
    expect(menuScreen).toContain("Need a hand?");
    expect(menuScreen).toContain("Switch Model");
    expect(menuScreen).toContain("Resume Session");

    // Clicking a Clippy menu item runs its command and closes the menu
    const modelItem = app.find("Switch Model");
    expect(modelItem).not.toBeNull();
    if (modelItem) {
      app.click(modelItem.x, modelItem.y);
      app.settle();
    }
    expect(spy.commands).toContain("/model");
    expect(app.screen().join("\n")).not.toContain("Switch Model");
  });
});
