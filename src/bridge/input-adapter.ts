import type { TuiMouseEvent, TuiMouseEventType } from "@earendil-works/pi-tui";
import type { Key, Mouse, Rect } from "tui";

function modifierParam(key: Pick<Key, "shift" | "alt" | "ctrl">): number {
  let mask = 0;
  if (key.shift) {
    mask |= 1;
  }
  if (key.alt) {
    mask |= 2;
  }
  if (key.ctrl) {
    mask |= 4;
  }
  return mask === 0 ? 0 : mask + 1;
}

const ARROW_FINAL: Record<string, string> = {
  up: "A",
  down: "B",
  right: "C",
  left: "D",
  home: "H",
  end: "F",
};

const TILDE_CODE: Record<string, number> = {
  insert: 2,
  delete: 3,
  pageup: 5,
  pagedown: 6,
  f5: 15,
  f6: 17,
  f7: 18,
  f8: 19,
  f9: 20,
  f10: 21,
  f11: 23,
  f12: 24,
};

const MAC_ALT_BASE_MAP: Record<string, string> = {
  π: "p",
  ß: "s",
  "®": "r",
  ˆ: "i",
  "¬": "l",
  "˜": "n",
  "˚": "k",
  "†": "t",
  œ: "q",
  "∑": "w",
  "´": "e",
  "¥": "y",
  "¨": "u",
  ø: "o",
  å: "a",
  "∂": "d",
  ƒ: "f",
  "©": "g",
  "˙": "h",
  "∆": "j",
  Ω: "z",
  "≈": "x",
  ç: "c",
  "√": "v",
  "∫": "b",
  µ: "m",
};

const SS3_FN_FINAL: Record<string, string> = {
  f1: "P",
  f2: "Q",
  f3: "R",
  f4: "S",
};

/**
 * Convert a `vercel-labs/tui` `Key` event into a VT / Kitty CSI-u escape sequence
 * recognized by `@earendil-works/pi-tui`'s `matchesKey` and `Component.handleInput`.
 * Returns `null` for non-keyboard events (`mouse`, `focus`, `blur`, `reply`, standalone
 * modifiers, or key release events).
 */
export function tuiKeyToRawInput(key: Key): string | null {
  if (key.event === "release") {
    return null;
  }

  switch (key.name) {
    case "mouse":
    case "focus":
    case "blur":
    case "reply":
    case "shift":
    case "ctrl":
    case "alt":
      return null;

    case "paste":
      return `\x1b[200~${key.text}\x1b[201~`;

    case "enter":
    case "newline": {
      const mod = modifierParam(key);
      return mod === 0 ? "\r" : `\x1b[13;${mod}u`;
    }

    case "tab": {
      const mod = modifierParam(key);
      if (mod === 0) {
        return "\t";
      }
      if (key.shift && !key.alt && !key.ctrl) {
        return "\x1b[Z";
      }
      return `\x1b[9;${mod}u`;
    }

    case "escape": {
      const mod = modifierParam(key);
      return mod === 0 ? "\x1b" : `\x1b[27;${mod}u`;
    }

    case "backspace": {
      const mod = modifierParam(key);
      if (mod === 0) {
        return "\x7f";
      }
      if (key.alt && !key.shift && !key.ctrl) {
        return "\x1b\x7f";
      }
      return `\x1b[127;${mod}u`;
    }

    case "up":
    case "down":
    case "left":
    case "right":
    case "home":
    case "end": {
      const finalChar = ARROW_FINAL[key.name];
      const mod = modifierParam(key);
      return mod === 0 ? `\x1b[${finalChar}` : `\x1b[1;${mod}${finalChar}`;
    }

    case "insert":
    case "delete":
    case "pageup":
    case "pagedown":
    case "f5":
    case "f6":
    case "f7":
    case "f8":
    case "f9":
    case "f10":
    case "f11":
    case "f12": {
      const code = TILDE_CODE[key.name];
      const mod = modifierParam(key);
      return mod === 0 ? `\x1b[${code}~` : `\x1b[${code};${mod}~`;
    }

    case "f1":
    case "f2":
    case "f3":
    case "f4": {
      const finalChar = SS3_FN_FINAL[key.name];
      const mod = modifierParam(key);
      return mod === 0 ? `\x1bO${finalChar}` : `\x1b[1;${mod}${finalChar}`;
    }

    case "char": {
      if (key.ctrl || key.alt) {
        const baseChar =
          key.base === "space"
            ? " "
            : key.base.length === 1
              ? key.base
              : key.text.length > 0
                ? (key.text[0] ?? "")
                : "";
        if (baseChar.length === 0) {
          return null;
        }
        const rawLower = baseChar.toLowerCase();
        const lower = key.alt ? (MAC_ALT_BASE_MAP[rawLower] ?? rawLower) : rawLower;
        const code = lower.charCodeAt(0);

        if (key.ctrl && !key.alt && !key.shift) {
          if (code >= 0x61 && code <= 0x7a) {
            return String.fromCharCode(code - 96);
          }
          if (lower === " ") {
            return "\x00";
          }
        }

        const mod = modifierParam(key);
        return `\x1b[${code};${mod}u`;
      }

      if (key.text.length > 0) {
        return key.text;
      }
      if (key.base === "space") {
        return " ";
      }
      return key.base.length === 1 ? key.base : null;
    }
  }
}

export interface TuiMouseConversionOptions {
  shift?: boolean;
  alt?: boolean;
  ctrl?: boolean;
  clickCount?: number;
  wheelStep?: number;
}

/**
 * Convert a `vercel-labs/tui` `Mouse` payload relative to a target `Rect` into a
 * normalized `@earendil-works/pi-tui` `TuiMouseEvent`.
 */
export function tuiMouseToPiMouse(
  mouse: Mouse,
  rect: Rect,
  clickCountOrOptions?: number | TuiMouseConversionOptions,
): TuiMouseEvent {
  const options: TuiMouseConversionOptions =
    typeof clickCountOrOptions === "number"
      ? { clickCount: clickCountOrOptions }
      : (clickCountOrOptions ?? {});

  const wheelStep = options.wheelStep ?? 3;
  let type: TuiMouseEventType;
  let wheelDelta: number | undefined;

  switch (mouse.action) {
    case "press":
      type = "press";
      break;
    case "release":
      type = options.clickCount && options.clickCount > 0 ? "click" : "release";
      break;
    case "drag":
      type = "drag";
      break;
    case "move":
      type = "move";
      break;
    case "scroll-up":
      type = "wheel";
      wheelDelta = -wheelStep;
      break;
    case "scroll-down":
      type = "wheel";
      wheelDelta = wheelStep;
      break;
    case "scroll-left":
    case "scroll-right":
      type = "wheel";
      wheelDelta = 0;
      break;
  }

  return {
    type,
    button: mouse.button,
    x: mouse.x - rect.x,
    y: mouse.y - rect.y,
    screenX: mouse.x,
    screenY: mouse.y,
    width: rect.columns,
    height: rect.rows,
    shift: options.shift ?? false,
    alt: options.alt ?? false,
    ctrl: options.ctrl ?? false,
    ...(wheelDelta !== undefined ? { wheelDelta } : {}),
    ...(options.clickCount !== undefined ? { clickCount: options.clickCount } : {}),
  };
}
