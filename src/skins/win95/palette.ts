import type { Rect } from "tui";

/** Authentic Windows 95 / 98 color palette. */
export const WIN95 = {
  desktopTeal: "#008080",
  desktopShadow: "#004d4d",
  face: "#c0c0c0",
  faceDark: "#a8a8a8",
  light: "#ffffff",
  lightInner: "#dfdfdf",
  shadow: "#808080",
  darkShadow: "#000000",
  text: "#000000",
  textMuted: "#555555",
  textInverse: "#ffffff",

  // Win98 active & inactive titlebars
  titleActiveStart: "#000080",
  titleActiveEnd: "#1084d0",
  titleInactiveStart: "#808080",
  titleInactiveEnd: "#b5b5b5",
  selectionBg: "#000080",
  selectionFg: "#ffffff",

  // Document & editor surfaces
  windowBg: "#ffffff",
  windowText: "#000000",
  codeBg: "#f2f2f2",
  userHeading: "#000080",
  toolHeaderBg: "#d4d0c8",
  diffAdd: "#007700",
  diffRemove: "#aa0000",

  // Clippy speech bubble
  bubbleBg: "#ffffe1",
  bubbleBorder: "#000000",
  bubbleText: "#000000",

  // CRT / Oscilloscope / TaskMgr
  crtBg: "#081008",
  crtGrid: "#0f380f",
  crtGreen: "#00ff41",
  crtCyan: "#00e5cc",
  crtYellow: "#ffdd00",
  crtRed: "#ff2a2a",

  // Mini-BSOD & error
  bsodBlue: "#0000aa",
  bsodText: "#ffffff",
  errorRed: "#cc0000",
  warningAmber: "#b36b00",
  successGreen: "#008800",

  // Disk Defragmenter block legend
  defragUnmoved: "#0044cc",
  defragOptimized: "#00c8c8",
  defragReading: "#00bb00",
  defragWriting: "#dd2222",
  defragFree: "#ffffff",
} as const;

/** Normalized RGB triplets `[r, g, b]` in `[0, 1]` for `drawShader` gradients. */
export const WIN95_GRADIENT = {
  activeStart: [0, 0, 128 / 255] as const,
  activeEnd: [16 / 255, 132 / 255, 208 / 255] as const,
  inactiveStart: [128 / 255, 128 / 255, 128 / 255] as const,
  inactiveEnd: [181 / 255, 181 / 255, 181 / 255] as const,
} as const;

/** Return true if `(x, y)` lies inside `rect`. */
export function pointInRect(x: number, y: number, rect: Rect | null | undefined): boolean {
  if (!rect || rect.columns <= 0 || rect.rows <= 0) {
    return false;
  }
  return x >= rect.x && x < rect.x + rect.columns && y >= rect.y && y < rect.y + rect.rows;
}

/** Clamp a numeric value to `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}
