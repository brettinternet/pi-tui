import { describe, expect, test } from "bun:test";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { Component, EditorComponent, OverlayHandle } from "@earendil-works/pi-tui";
import type { Key } from "tui";
import { ShimTUI } from "../src/bridge/shim-tui.ts";
import { createPiRuntimeBridge } from "../src/runtime/session-bridge.ts";
import { createExtensionUIContext } from "../src/runtime/ui-context.ts";
import { createAppStore } from "../src/state/store.ts";

function makeKey(partial: Partial<Key> & { name: Key["name"] }): Key {
  return {
    base: partial.name,
    text: "",
    shift: false,
    alt: false,
    ctrl: false,
    alone: true,
    event: "press",
    ...partial,
  };
}

describe("ExtensionUIContext", () => {
  test("select, confirm, input, and editor resolve via resolveDialog", async () => {
    const store = createAppStore();
    const tui = new ShimTUI({
      onOverlayChange: (overlays) => store.setOverlays(overlays),
    });
    const ui = createExtensionUIContext({ store, tui, livePollIntervalMs: 0 });

    const selectPromise = ui.select("Pick skin", ["modern", "win95"]);
    expect(store.getState().dialog?.kind).toBe("select");
    ui.resolveDialog("win95");
    expect(await selectPromise).toBe("win95");
    expect(store.getState().dialog).toBeNull();

    const confirmPromise = ui.confirm("Delete?", "Remove temporary file?");
    expect(store.getState().dialog?.kind).toBe("confirm");
    ui.resolveDialog(true);
    expect(await confirmPromise).toBe(true);

    const inputPromise = ui.input("Name", "Enter name");
    expect(store.getState().dialog?.kind).toBe("input");
    ui.resolveDialog("pi-tui");
    expect(await inputPromise).toBe("pi-tui");

    const editorPromise = ui.editor("Notes", "initial");
    expect(store.getState().dialog?.kind).toBe("editor");
    ui.resolveDialog("updated text");
    expect(await editorPromise).toBe("updated text");

    ui.dispose();
  });

  test("dialogs auto-dismiss on AbortSignal and timeout", async () => {
    const store = createAppStore();
    const tui = new ShimTUI();
    const ui = createExtensionUIContext({ store, tui, livePollIntervalMs: 0 });

    const abortController = new AbortController();
    const abortedPromise = ui.select("Aborted", ["a", "b"], { signal: abortController.signal });
    expect(store.getState().dialog?.kind).toBe("select");
    abortController.abort();
    expect(await abortedPromise).toBeUndefined();
    expect(store.getState().dialog).toBeNull();

    const timedOutConfirm = ui.confirm("Timeout", "Waiting...", { timeout: 20 });
    expect(store.getState().dialog?.kind).toBe("confirm");
    expect(await timedOutConfirm).toBe(false);
    expect(store.getState().dialog).toBeNull();

    ui.dispose();
  });

  test("custom overlays preserve focus for nonCapturing, invoke onHandle, track blocked, and dispose", async () => {
    const store = createAppStore();
    const tui = new ShimTUI({
      onOverlayChange: (overlays) => store.setOverlays(overlays),
    });
    const ui = createExtensionUIContext({ store, tui, livePollIntervalMs: 0 });

    const baseComponent: Component = {
      render: () => ["base"],
      invalidate() {},
    };
    tui.setFocus(baseComponent);

    let capturedHandle: OverlayHandle | undefined;
    let disposed = false;
    let finishOverlay!: (value: string) => void;

    const overlayPromise = ui.custom<string>(
      (_tui, _theme, _kb, done) => {
        finishOverlay = done;
        return {
          render: () => ["toast-overlay"],
          invalidate() {},
          dispose() {
            disposed = true;
          },
        };
      },
      {
        overlay: true,
        overlayOptions: () => ({ nonCapturing: true, anchor: "top-right" }),
        onHandle: (handle) => {
          capturedHandle = handle;
        },
        blocked: { kind: "question", message: "Waiting for answer" },
      },
    );

    // Wait a microtask for async factory resolution
    await Promise.resolve();

    expect(capturedHandle).toBeDefined();
    expect(store.getState().overlays).toHaveLength(1);
    expect(store.getState().overlays[0]?.nonCapturing).toBe(true);
    expect(tui.getFocusedComponent()).toBe(baseComponent);
    expect(ui.getBlockedStatus()).toEqual({ kind: "question", message: "Waiting for answer" });

    finishOverlay("accepted");
    expect(await overlayPromise).toBe("accepted");
    expect(disposed).toBe(true);
    expect(store.getState().overlays).toHaveLength(0);
    expect(ui.getBlockedStatus()).toBeNull();

    ui.dispose();
  });

  test("widgets, statuses, notifications, terminal input, and theme switching work and dispose cleanly", () => {
    const store = createAppStore();
    const tui = new ShimTUI();
    const ui = createExtensionUIContext({ store, tui, livePollIntervalMs: 0 });

    let firstWidgetDisposed = false;
    ui.setWidget("status-card", () => ({
      render: () => ["widget v1"],
      invalidate() {},
      dispose() {
        firstWidgetDisposed = true;
      },
    }));
    expect(store.getState().widgets).toHaveLength(1);

    // Replacing widget disposes the previous component
    ui.setWidget("status-card", ["line 1", "line 2"], { placement: "belowEditor" });
    expect(firstWidgetDisposed).toBe(true);
    expect(store.getState().widgets[0]?.placement).toBe("belowEditor");
    expect(store.getState().widgets[0]?.lines).toEqual(["line 1", "line 2"]);

    ui.setWidget("status-card", undefined);
    expect(store.getState().widgets).toHaveLength(0);

    ui.setStatus("git", "main");
    expect(store.getState().statuses.git).toBe("main");
    ui.setStatus("git", undefined);
    expect(store.getState().statuses.git).toBeUndefined();

    ui.notify("Saved", "info");
    expect(store.getState().toasts).toHaveLength(1);

    const received: string[] = [];
    const unsubInput = ui.onTerminalInput((data) => {
      received.push(data);
      return { consume: true };
    });
    expect(tui.dispatchInput("x")).toBe(true);
    expect(received).toEqual(["x"]);
    unsubInput();
    expect(tui.dispatchInput("y")).toBe(false);

    expect(ui.getAllThemes().map((t) => t.name)).toContain("dark");
    expect(ui.setTheme("light").success).toBe(true);
    expect(ui.theme.name).toBe("light");
    expect(ui.setTheme("nonexistent").success).toBe(false);

    ui.dispose();
  });

  test("setEditorComponent syncs LiveVisualizer frames into AppStore.live and deactivates on clear", () => {
    const store = createAppStore();
    const tui = new ShimTUI({ columns: 80, rows: 24 });
    const ui = createExtensionUIContext({ store, tui, livePollIntervalMs: 0 });

    class LiveVisualizer implements EditorComponent {
      private value = "";
      lines = [
        "LIVE · Listening",
        "▂▄▆█▆▄▂▁▂▄▆█",
        "You: open the store file",
        "Agent: reading src/state/store.ts",
      ];
      render(): string[] {
        return this.lines;
      }
      invalidate(): void {}
      getText(): string {
        return this.value;
      }
      setText(text: string): void {
        this.value = text;
      }
      handleInput(_data: string): void {}
    }

    const factory = () => new LiveVisualizer();
    ui.setEditorComponent(factory);

    expect(ui.getEditorComponent()).toBe(factory);
    expect(store.getState().customEditor).not.toBeNull();
    expect(store.getState().live.active).toBe(true);
    expect(store.getState().live.phase).toBe("listening");
    expect(store.getState().live.inputLevel).toBeGreaterThan(0);
    expect(store.getState().live.transcripts).toHaveLength(2);

    ui.setEditorComponent(undefined);
    expect(store.getState().customEditor).toBeNull();
    expect(store.getState().live.active).toBe(false);

    ui.dispose();
  });
});

describe("PiRuntimeBridge", () => {
  test("routes slash commands, shortcuts, and AgentSessionEvents into AppStore", async () => {
    let quitCalled = false;
    const bridge = await createPiRuntimeBridge({
      demo: true,
      skin: "modern",
      onQuit: () => {
        quitCalled = true;
      },
    });

    // Slash commands
    bridge.actions.executeCommand("/skin win95");
    expect(bridge.store.getState().skin).toBe("win95");

    bridge.actions.executeCommand("/drawer tools");
    expect(bridge.store.getState().drawer.open).toBe(true);
    expect(bridge.store.getState().drawer.tab).toBe("tools");

    const prevClippy = bridge.store.getState().clippyVisible;
    bridge.actions.executeCommand("/clippy");
    expect(bridge.store.getState().clippyVisible).toBe(!prevClippy);

    bridge.actions.executeCommand("/palette");
    expect(bridge.store.getState().palette.open).toBe(true);

    // Escape closes palette
    expect(bridge.handleKey(makeKey({ name: "escape" }))).toBe(true);
    expect(bridge.store.getState().palette.open).toBe(false);

    // Alt+S toggles skin back to modern
    expect(bridge.handleKey(makeKey({ name: "char", base: "s", alt: true }))).toBe(true);
    expect(bridge.store.getState().skin).toBe("modern");

    // Ctrl+O toggles tools expanded
    expect(bridge.handleKey(makeKey({ name: "char", base: "o", ctrl: true }))).toBe(true);
    expect(bridge.store.getState().toolsExpanded).toBe(true);

    // AgentSessionEvent streaming pipeline
    bridge.handleSessionEvent({ type: "agent_start" });
    expect(bridge.store.getState().phase).toBe("thinking");

    bridge.handleSessionEvent({
      type: "message_start",
      message: {
        role: "assistant",
        content: [],
        api: "anthropic-messages",
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.now(),
      },
    } as AgentSessionEvent);

    bridge.handleSessionEvent({
      type: "message_update",
      message: {} as never,
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: "Hello ",
        partial: {} as never,
      },
    } as AgentSessionEvent);

    bridge.handleSessionEvent({
      type: "tool_execution_start",
      toolCallId: "t1",
      toolName: "read",
      args: { path: "src/cli.ts" },
    });
    expect(bridge.store.getState().phase).toBe("tool");
    expect(bridge.store.getState().activeTools).toHaveLength(1);

    bridge.handleSessionEvent({
      type: "tool_execution_end",
      toolCallId: "t1",
      toolName: "read",
      result: { content: [{ type: "text", text: "file contents" }] },
      isError: false,
    });
    expect(bridge.store.getState().activeTools).toHaveLength(0);

    bridge.handleSessionEvent({ type: "compaction_start", reason: "manual" });
    expect(bridge.store.getState().compaction.active).toBe(true);
    bridge.handleSessionEvent({
      type: "compaction_end",
      reason: "manual",
      result: {
        summary: "Compacted history",
        firstKeptEntryId: "e1",
        tokensBefore: 42000,
      },
      aborted: false,
      willRetry: false,
    });
    expect(bridge.store.getState().compaction.active).toBe(false);

    bridge.actions.executeCommand("/quit");
    expect(quitCalled).toBe(true);

    await bridge.dispose();
  });
});
