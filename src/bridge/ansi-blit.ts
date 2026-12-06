import { CURSOR_MARKER } from "@earendil-works/pi-tui";
import { type Color, type Frame, fill, type Rect, type StyleInput, write } from "tui";

/** Zero-width APC marker starting a fake cursor span from `@earendil-works/pi-tui`. */
export const FAKE_CURSOR_START = "\u001b_pi:fc\u0007";
/** Zero-width APC marker ending a fake cursor span from `@earendil-works/pi-tui`. */
export const FAKE_CURSOR_END = "\u001b_pi:/fc\u0007";

export interface AnsiBlitOptions {
  /** Update `frame.cursor` when `CURSOR_MARKER` is encountered (default: `true`). */
  trackCursor?: boolean;
  /** Default foreground color used after SGR reset (`0` / `39`). */
  defaultFg?: Color;
  /** Default background color used after SGR reset (`0` / `49`). */
  defaultBg?: Color;
  /** First line index in `lines` to render (default: `0`). */
  scrollOffset?: number;
  /** Fill `rect` with `defaultBg` before blitting lines (default: `false`). */
  fillBackground?: boolean;
  /**
   * Override fake cursor rendering (`FAKE_CURSOR_START`..`FAKE_CURSOR_END`).
   * - `true`: always render fake cursor spans with inverse video.
   * - `false`: never invert fake cursor spans.
   * - `undefined` (default): invert fake cursor spans unless immediately preceded
   *   by `CURSOR_MARKER` when `trackCursor` is enabled.
   */
  showFakeCursor?: boolean;
}

export interface AnsiBlitResult {
  linesRendered: number;
  cursor: { x: number; y: number } | null;
}

interface SgrState {
  fg: Color;
  bg: Color;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  strikethrough: boolean;
  link?: string;
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): `#${string}` {
  const rr = clampByte(r).toString(16).padStart(2, "0");
  const gg = clampByte(g).toString(16).padStart(2, "0");
  const bb = clampByte(b).toString(16).padStart(2, "0");
  return `#${rr}${gg}${bb}`;
}

function resetSgr(state: SgrState, defaultFg: Color, defaultBg: Color): void {
  state.fg = defaultFg;
  state.bg = defaultBg;
  state.bold = false;
  state.dim = false;
  state.italic = false;
  state.underline = false;
  state.inverse = false;
  state.strikethrough = false;
}

function applyExtendedColor(
  parts: readonly number[],
  index: number,
  isBg: boolean,
  state: SgrState,
): number {
  const mode = parts[index + 1];
  if (mode === 5) {
    const paletteIndex = parts[index + 2];
    if (paletteIndex !== undefined && Number.isFinite(paletteIndex)) {
      const color = clampByte(paletteIndex);
      if (isBg) {
        state.bg = color;
      } else {
        state.fg = color;
      }
    }
    return index + 2;
  }
  if (mode === 2) {
    const r = parts[index + 2];
    const g = parts[index + 3];
    const b = parts[index + 4];
    if (r !== undefined && g !== undefined && b !== undefined) {
      const hex = rgbToHex(r, g, b);
      if (isBg) {
        state.bg = hex;
      } else {
        state.fg = hex;
      }
    }
    return index + 4;
  }
  return index;
}

function applyColonExtendedColor(
  subparams: readonly string[],
  isBg: boolean,
  state: SgrState,
): void {
  const mode = Number.parseInt(subparams[1] ?? "", 10);
  if (mode === 5) {
    const idx = Number.parseInt(subparams[2] ?? "", 10);
    if (Number.isFinite(idx)) {
      const color = clampByte(idx);
      if (isBg) {
        state.bg = color;
      } else {
        state.fg = color;
      }
    }
    return;
  }
  if (mode === 2) {
    // Support both `38:2:r:g:b` (5 parts) and ITU T.416 `38:2:cs:r:g:b` (6+ parts)
    const offset = subparams.length >= 6 ? 3 : 2;
    const r = Number.parseInt(subparams[offset] ?? "", 10);
    const g = Number.parseInt(subparams[offset + 1] ?? "", 10);
    const b = Number.parseInt(subparams[offset + 2] ?? "", 10);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const hex = rgbToHex(r, g, b);
      if (isBg) {
        state.bg = hex;
      } else {
        state.fg = hex;
      }
    }
  }
}

function applySgrParams(
  rawParams: string,
  state: SgrState,
  defaultFg: Color,
  defaultBg: Color,
): void {
  if (rawParams.length === 0) {
    resetSgr(state, defaultFg, defaultBg);
    return;
  }

  const tokens = rawParams.split(";");
  const numericTokens: number[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (token.includes(":")) {
      const subparams = token.split(":");
      const head = Number.parseInt(subparams[0] ?? "", 10);
      if (head === 38 || head === 48) {
        applyColonExtendedColor(subparams, head === 48, state);
      } else if (head === 4) {
        // Curly/colored underline subparam e.g. `4:3` or `4:0`
        const sub = Number.parseInt(subparams[1] ?? "1", 10);
        state.underline = sub !== 0;
      }
      numericTokens.push(-1);
      continue;
    }
    numericTokens.push(token.length === 0 ? 0 : Number.parseInt(token, 10));
  }

  for (let i = 0; i < numericTokens.length; i++) {
    const code = numericTokens[i];
    if (code === undefined || code < 0 || Number.isNaN(code)) {
      continue;
    }

    if (code === 0) {
      resetSgr(state, defaultFg, defaultBg);
    } else if (code === 1) {
      state.bold = true;
    } else if (code === 2) {
      state.dim = true;
    } else if (code === 3) {
      state.italic = true;
    } else if (code === 4) {
      state.underline = true;
    } else if (code === 7) {
      state.inverse = true;
    } else if (code === 9) {
      state.strikethrough = true;
    } else if (code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code === 23) {
      state.italic = false;
    } else if (code === 24) {
      state.underline = false;
    } else if (code === 27) {
      state.inverse = false;
    } else if (code === 29) {
      state.strikethrough = false;
    } else if (code >= 30 && code <= 37) {
      state.fg = code - 30;
    } else if (code === 38) {
      i = applyExtendedColor(numericTokens, i, false, state);
    } else if (code === 39) {
      state.fg = defaultFg;
    } else if (code >= 40 && code <= 47) {
      state.bg = code - 40;
    } else if (code === 48) {
      i = applyExtendedColor(numericTokens, i, true, state);
    } else if (code === 49) {
      state.bg = defaultBg;
    } else if (code >= 90 && code <= 97) {
      state.fg = code - 90 + 8;
    } else if (code >= 100 && code <= 107) {
      state.bg = code - 100 + 8;
    }
  }
}

function resolveStyleId(frame: Frame, state: SgrState, fakeCursorActive: boolean): number {
  const inverse = fakeCursorActive ? !state.inverse : state.inverse;
  const input: StyleInput = {
    fg: state.fg,
    bg: state.bg,
    bold: state.bold,
    dim: state.dim,
    italic: state.italic,
    underline: state.underline,
    inverse,
    strikethrough: state.strikethrough,
    link: state.link,
  };
  return frame.styles.style(input);
}

/** Find the end index (exclusive) of an OSC / APC / DCS string terminated by BEL or ST (`ESC \`). */
function findStringTerminator(
  line: string,
  start: number,
): { payloadEnd: number; nextIndex: number } {
  for (let i = start; i < line.length; i++) {
    const ch = line.charCodeAt(i);
    if (ch === 0x07) {
      return { payloadEnd: i, nextIndex: i + 1 };
    }
    if (ch === 0x1b && line.charCodeAt(i + 1) === 0x5c) {
      return { payloadEnd: i, nextIndex: i + 2 };
    }
  }
  return { payloadEnd: line.length, nextIndex: line.length };
}

/**
 * Parse ANSI SGR, OSC 8 hyperlinks, wide graphemes, `CURSOR_MARKER`, and fake cursor
 * sequences from `lines` and blit them into `frame.cells` clipped strictly to `rect`.
 */
export function blitAnsiLines(
  frame: Frame,
  rect: Rect,
  lines: readonly string[],
  options: AnsiBlitOptions = {},
): AnsiBlitResult {
  const trackCursor = options.trackCursor ?? true;
  const defaultFg: Color = options.defaultFg ?? "default";
  const defaultBg: Color = options.defaultBg ?? "default";
  const scrollOffset = Math.max(0, Math.floor(options.scrollOffset ?? 0));

  const clipLeft = Math.max(0, Math.floor(rect.x));
  const clipTop = Math.max(0, Math.floor(rect.y));
  const clipRight = Math.min(frame.cells.columns, Math.floor(rect.x + rect.columns));
  const clipBottom = Math.min(frame.cells.rows, Math.floor(rect.y + rect.rows));

  if (clipLeft >= clipRight || clipTop >= clipBottom) {
    return { linesRendered: 0, cursor: null };
  }

  if (options.fillBackground) {
    const bgStyle = frame.styles.style({ fg: defaultFg, bg: defaultBg });
    fill(
      frame.cells,
      {
        x: clipLeft,
        y: clipTop,
        columns: clipRight - clipLeft,
        rows: clipBottom - clipTop,
      },
      bgStyle,
    );
  }

  const sgr: SgrState = {
    fg: defaultFg,
    bg: defaultBg,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
    strikethrough: false,
    link: undefined,
  };

  let cursor: { x: number; y: number } | null = null;
  let linesRendered = 0;

  for (let rowOffset = 0; rowOffset < rect.rows; rowOffset++) {
    const screenY = Math.floor(rect.y) + rowOffset;
    if (screenY < clipTop) {
      continue;
    }
    if (screenY >= clipBottom) {
      break;
    }

    const lineIndex = scrollOffset + rowOffset;
    if (lineIndex >= lines.length) {
      break;
    }

    const line = lines[lineIndex] ?? "";
    linesRendered += 1;

    // Reset SGR per line so bleed from a truncated line never leaks onto the next row
    resetSgr(sgr, defaultFg, defaultBg);
    sgr.link = undefined;

    let col = Math.floor(rect.x);
    let i = 0;
    let inFakeCursor = false;
    let justSawHardwareCursor = false;

    while (i < line.length) {
      const escIndex = line.indexOf("\x1b", i);
      const textEnd = escIndex === -1 ? line.length : escIndex;

      if (textEnd > i) {
        const segment = line.slice(i, textEnd);
        if (col < clipRight) {
          const styleId = resolveStyleId(frame, sgr, inFakeCursor);
          col = write(frame.cells, col, screenY, segment, styleId, clipRight);
        }
        justSawHardwareCursor = false;
        i = textEnd;
      }

      if (escIndex === -1) {
        break;
      }

      // Fast-path exact Pi cursor markers
      if (line.startsWith(CURSOR_MARKER, i)) {
        if (trackCursor && col >= clipLeft && col < clipRight) {
          cursor = { x: col, y: screenY };
          frame.cursor = cursor;
        }
        justSawHardwareCursor = true;
        i += CURSOR_MARKER.length;
        continue;
      }

      if (line.startsWith(FAKE_CURSOR_START, i)) {
        const shouldInvert =
          options.showFakeCursor === true ||
          (options.showFakeCursor !== false && !(trackCursor && justSawHardwareCursor));
        inFakeCursor = shouldInvert;
        justSawHardwareCursor = false;
        i += FAKE_CURSOR_START.length;
        continue;
      }

      if (line.startsWith(FAKE_CURSOR_END, i)) {
        inFakeCursor = false;
        justSawHardwareCursor = false;
        i += FAKE_CURSOR_END.length;
        continue;
      }

      const next = line.charCodeAt(i + 1);

      // CSI sequence: ESC [ ... <final 0x40..0x7E>
      if (next === 0x5b) {
        let j = i + 2;
        while (j < line.length) {
          const code = line.charCodeAt(j);
          if (code >= 0x40 && code <= 0x7e) {
            break;
          }
          j++;
        }
        if (j < line.length) {
          const finalByte = line.charCodeAt(j);
          if (finalByte === 0x6d) {
            // 'm' -> SGR
            applySgrParams(line.slice(i + 2, j), sgr, defaultFg, defaultBg);
          }
          i = j + 1;
        } else {
          i = line.length;
        }
        continue;
      }

      // OSC sequence: ESC ] ... (BEL | ST)
      if (next === 0x5d) {
        const { payloadEnd, nextIndex } = findStringTerminator(line, i + 2);
        const payload = line.slice(i + 2, payloadEnd);
        if (payload.startsWith("8;")) {
          const secondSemi = payload.indexOf(";", 2);
          if (secondSemi !== -1) {
            const url = payload.slice(secondSemi + 1);
            sgr.link = url.length > 0 ? url : undefined;
          }
        }
        i = nextIndex;
        continue;
      }

      // APC (ESC _), DCS (ESC P), PM (ESC ^), SOS (ESC X)
      if (next === 0x5f || next === 0x50 || next === 0x5e || next === 0x58) {
        const { nextIndex } = findStringTerminator(line, i + 2);
        i = nextIndex;
        continue;
      }

      // Other 2-byte ESC sequence (e.g. ESC ( B)
      if (next === 0x28 || next === 0x29 || next === 0x2a || next === 0x2b) {
        i = Math.min(line.length, i + 3);
        continue;
      }

      i = Math.min(line.length, i + 2);
    }
  }

  return { linesRendered, cursor };
}
