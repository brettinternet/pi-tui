import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Component, type Focusable, getKeybindings, matchesKey } from "@earendil-works/pi-tui";
import type { Key, Mouse } from "tui";
import { tuiKeyToRawInput, tuiMouseToPiMouse } from "../src/bridge/input-adapter.ts";
import { ShimTUI } from "../src/bridge/shim-tui.ts";
import { createPiKeybindings } from "../src/runtime/keybindings.ts";

function makeKey(partial: Partial<Key> & { name: Key["name"] }): Key {
  return {
    text: "",
    base: partial.name,
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
    ...partial,
  };
}

describe("tuiKeyToRawInput", () => {
  test("translates printable chars, bracketed paste, and ignored events", () => {
    expect(tuiKeyToRawInput(makeKey({ name: "char", text: "a", base: "a" }))).toBe("a");
    expect(tuiKeyToRawInput(makeKey({ name: "char", text: "A", base: "a", shift: true }))).toBe(
      "A",
    );
    expect(tuiKeyToRawInput(makeKey({ name: "paste", text: "line1\nline2" }))).toBe(
      "\x1b[200~line1\nline2\x1b[201~",
    );
    expect(tuiKeyToRawInput(makeKey({ name: "char", text: "a", event: "release" }))).toBeNull();
    expect(tuiKeyToRawInput(makeKey({ name: "mouse" }))).toBeNull();
    expect(tuiKeyToRawInput(makeKey({ name: "focus" }))).toBeNull();
  });

  test("produces VT / CSI-u sequences recognized by pi-tui matchesKey", () => {
    const cases: Array<[Key, Parameters<typeof matchesKey>[1]]> = [
      [makeKey({ name: "enter" }), "enter"],
      [makeKey({ name: "enter", shift: true }), "shift+enter"],
      [makeKey({ name: "enter", alt: true }), "alt+enter"],
      [makeKey({ name: "tab" }), "tab"],
      [makeKey({ name: "tab", shift: true }), "shift+tab"],
      [makeKey({ name: "escape" }), "escape"],
      [makeKey({ name: "backspace" }), "backspace"],
      [makeKey({ name: "backspace", alt: true }), "alt+backspace"],
      [makeKey({ name: "delete" }), "delete"],
      [makeKey({ name: "home" }), "home"],
      [makeKey({ name: "end" }), "end"],
      [makeKey({ name: "pageup" }), "pageUp"],
      [makeKey({ name: "pagedown" }), "pageDown"],
      [makeKey({ name: "up" }), "up"],
      [makeKey({ name: "down" }), "down"],
      [makeKey({ name: "left", ctrl: true }), "ctrl+left"],
      [makeKey({ name: "right", alt: true }), "alt+right"],
      [makeKey({ name: "char", text: "c", base: "c", ctrl: true }), "ctrl+c"],
      [makeKey({ name: "char", text: "P", base: "p", ctrl: true, shift: true }), "ctrl+shift+p"],
      [makeKey({ name: "char", text: "x", base: "x", alt: true }), "alt+x"],
      [makeKey({ name: "f1" }), "f1"],
      [makeKey({ name: "f12" }), "f12"],
    ];

    for (const [key, keyId] of cases) {
      const raw = tuiKeyToRawInput(key);
      expect(raw).not.toBeNull();
      expect(matchesKey(raw ?? "", keyId)).toBe(true);
    }
  });
});

describe("tuiMouseToPiMouse", () => {
  test("converts coordinates relative to rect and maps scroll wheel deltas", () => {
    const rect = { x: 10, y: 5, columns: 40, rows: 12 };

    const press: Mouse = { action: "press", button: "left", x: 14, y: 8 };
    expect(tuiMouseToPiMouse(press, rect, { ctrl: true })).toEqual({
      type: "press",
      button: "left",
      x: 4,
      y: 3,
      screenX: 14,
      screenY: 8,
      width: 40,
      height: 12,
      shift: false,
      alt: false,
      ctrl: true,
    });

    const wheelUp: Mouse = { action: "scroll-up", button: "none", x: 12, y: 6 };
    const convertedWheel = tuiMouseToPiMouse(wheelUp, rect);
    expect(convertedWheel.type).toBe("wheel");
    expect(convertedWheel.wheelDelta).toBe(-3);

    const releaseClick: Mouse = { action: "release", button: "left", x: 14, y: 8 };
    const convertedClick = tuiMouseToPiMouse(releaseClick, rect, 2);
    expect(convertedClick.type).toBe("click");
    expect(convertedClick.clickCount).toBe(2);
  });
});

describe("ShimTUI", () => {
  test("manages overlay stack, focus restoration, and input dispatch", () => {
    let renders = 0;
    const received: string[] = [];

    const baseComponent: Component & Focusable = {
      focused: false,
      render: () => ["base"],
      invalidate: () => {},
      handleInput: (data) => received.push(`base:${data}`),
    };

    const overlayComponent: Component & Focusable = {
      focused: false,
      render: () => ["overlay"],
      invalidate: () => {},
      handleInput: (data) => received.push(`overlay:${data}`),
    };

    const shim = new ShimTUI({
      columns: 100,
      rows: 30,
      onRequestRender: () => {
        renders += 1;
      },
    });

    shim.setFocus(baseComponent);
    expect(baseComponent.focused).toBe(true);

    const handle = shim.showOverlay(overlayComponent);
    expect(shim.hasOverlay()).toBe(true);
    expect(overlayComponent.focused).toBe(true);
    expect(baseComponent.focused).toBe(false);

    shim.dispatchInput("x");
    expect(received).toEqual(["overlay:x"]);

    handle.setHidden(true);
    expect(shim.hasOverlay()).toBe(false);
    expect(baseComponent.focused).toBe(true);

    handle.setHidden(false);
    expect(overlayComponent.focused).toBe(true);

    handle.hide();
    expect(shim.hasOverlay()).toBe(false);
    expect(baseComponent.focused).toBe(true);
    expect(renders).toBeGreaterThan(0);
  });
});

describe("createPiKeybindings", () => {
  test("loads user keybindings.json overrides, registers with pi-tui, and matches Alt+P (including macOS Option+P)", () => {
    const dir = mkdtempSync(join(tmpdir(), "pitui-kb-"));
    try {
      writeFileSync(
        join(dir, "keybindings.json"),
        JSON.stringify({
          "app.model.select": "alt+p",
          "app.model.cycleForward": [],
          "tui.select.up": ["up", "ctrl+p"],
          "tui.select.down": ["down", "ctrl+n"],
        }),
      );

      const kb = createPiKeybindings(dir);
      const altPRaw = tuiKeyToRawInput(makeKey({ name: "char", text: "p", base: "p", alt: true }));
      const macAltPRaw = tuiKeyToRawInput(
        makeKey({ name: "char", text: "π", base: "π", alt: true }),
      );
      expect(altPRaw).not.toBeNull();
      expect(macAltPRaw).not.toBeNull();
      expect(kb.matches(altPRaw ?? "", "app.model.select")).toBe(true);
      expect(kb.matches(macAltPRaw ?? "", "app.model.select")).toBe(true);
      expect(kb.matches("\x10", "app.model.cycleForward")).toBe(false);
      // Global pi-tui keybindings manager is updated so Pi selector overlays honor Ctrl+P / Ctrl+N
      expect(getKeybindings().matches("\x10", "tui.select.up")).toBe(true);
      expect(getKeybindings().matches("\x0e", "tui.select.down")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
