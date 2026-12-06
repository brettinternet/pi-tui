import type { Rect, StyleInput, Theme } from "tui";
import { createTransition, easeOut, hexToRgbInt, mixHex } from "../../state/motion.ts";
import type { AgentPhase, AppState, ToastLevel } from "../../state/types.ts";

/** Accent trio for each reactive phase. */
export interface AccentTriple {
  readonly primary: `#${string}`;
  readonly glow: `#${string}`;
  readonly dim: `#${string}`;
}

export type PhaseAccentKey = AgentPhase | "voice";

/** Deep obsidian/slate truecolor palette for the Modern "Kinetic Craft" skin. */
export const MODERN_PALETTE = {
  canvas: "#0a0b0f",
  surface: "#11131a",
  elevated: "#181b24",
  elevatedHover: "#1f2330",
  backdrop: "#06070a",
  border: "#232735",
  borderStrong: "#343a4f",
  ink: "#eef0f6",
  secondary: "#9aa0b4",
  muted: "#5f667a",
  subtle: "#3b4256",
  codeBg: "#131620",
  codeInk: "#c9d4f0",
  userAccent: "#64748b",
  voiceInput: "#22d3ee",
  voiceInputDeep: "#0891b2",
  voiceOutput: "#f59e0b",
  voiceOutputViolet: "#a78bfa",
  diffAdd: "#10b981",
  diffAddBg: "#0f2922",
  diffRemove: "#f43f5e",
  diffRemoveBg: "#2e141c",
  success: "#10b981",
  warning: "#f59e0b",
  error: "#f43f5e",
  info: "#60a5fa",
} as const;

/** Phase-reactive accent color triplets. */
export const PHASE_ACCENTS: Record<PhaseAccentKey, AccentTriple> = {
  idle: { primary: "#3b4256", glow: "#5a637d", dim: "#222634" },
  streaming: { primary: "#3b82f6", glow: "#60a5fa", dim: "#1b3358" },
  thinking: { primary: "#8b5cf6", glow: "#a78bfa", dim: "#322059" },
  tool: { primary: "#06b6d4", glow: "#22d3ee", dim: "#123845" },
  voice: { primary: "#10b981", glow: "#34d399", dim: "#11392d" },
  compacting: { primary: "#f59e0b", glow: "#fbbf24", dim: "#452f0d" },
  retrying: { primary: "#f59e0b", glow: "#fb923c", dim: "#452611" },
  error: { primary: "#f43f5e", glow: "#fb7185", dim: "#481823" },
};

/** Resolve the semantic accent key from the current application state. */
export function resolveAccentKey(state: Readonly<AppState>): PhaseAccentKey {
  if (state.phase === "error") {
    return "error";
  }
  if (state.phase === "compacting") {
    return "compacting";
  }
  if (state.phase === "retrying") {
    return "retrying";
  }
  if (state.phase === "tool") {
    return "tool";
  }
  if (state.phase === "thinking") {
    return "thinking";
  }
  if (state.phase === "streaming") {
    return "streaming";
  }
  if (state.live.active) {
    return "voice";
  }
  return "idle";
}

/** Resolve the accent color for a toast severity level. */
export function toastAccent(level: ToastLevel): `#${string}` {
  switch (level) {
    case "success":
      return MODERN_PALETTE.success;
    case "warning":
      return MODERN_PALETTE.warning;
    case "error":
      return MODERN_PALETTE.error;
    case "info":
      return MODERN_PALETTE.info;
  }
}

/** Convert a `#rrggbb` hex string into normalized `[r, g, b]` floats in `[0, 1]`. */
export function hexToRgbFloat(hex: string): readonly [number, number, number] {
  const n = hexToRgbInt(hex);
  return [((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255];
}

/** Hit-test whether `(x, y)` lies within `rect`. */
export function rectContains(rect: Rect | null | undefined, x: number, y: number): boolean {
  if (!rect || rect.columns <= 0 || rect.rows <= 0) {
    return false;
  }
  return x >= rect.x && x < rect.x + rect.columns && y >= rect.y && y < rect.y + rect.rows;
}

/** Smoothly interpolated phase accent snapshot for a single frame. */
export interface ResolvedAccent {
  readonly key: PhaseAccentKey;
  readonly primary: `#${string}`;
  readonly glow: `#${string}`;
  readonly dim: `#${string}`;
  readonly moving: boolean;
}

/**
 * Smoothly interpolates between phase accent palettes without hard-snapping.
 * Quantizes transitions to 16 steps to keep `tui`'s style table compact, and
 * becomes completely inert (0% CPU) once settled.
 */
export interface PhaseAccentController {
  update(frame: import("tui").Frame, state: Readonly<AppState>): ResolvedAccent;
  reset(key?: PhaseAccentKey): void;
}

export function createPhaseAccentController(
  initialKey: PhaseAccentKey = "idle",
): PhaseAccentController {
  let currentKey: PhaseAccentKey = initialKey;
  let fromTriple: AccentTriple = PHASE_ACCENTS[initialKey];
  let toTriple: AccentTriple = PHASE_ACCENTS[initialKey];
  const blend = createTransition(1, { duration: 280, easing: easeOut });

  return {
    update(frame, state) {
      const nextKey = resolveAccentKey(state);
      if (nextKey !== currentKey) {
        const progress = blend.value;
        fromTriple = {
          primary: mixHex(fromTriple.primary, toTriple.primary, progress, 16),
          glow: mixHex(fromTriple.glow, toTriple.glow, progress, 16),
          dim: mixHex(fromTriple.dim, toTriple.dim, progress, 16),
        };
        toTriple = PHASE_ACCENTS[nextKey];
        currentKey = nextKey;
        blend.set(0);
        blend.to(1);
      }

      const t = blend.update(frame);
      if (t >= 1 && !blend.moving) {
        return {
          key: currentKey,
          primary: toTriple.primary,
          glow: toTriple.glow,
          dim: toTriple.dim,
          moving: false,
        };
      }

      return {
        key: currentKey,
        primary: mixHex(fromTriple.primary, toTriple.primary, t, 16),
        glow: mixHex(fromTriple.glow, toTriple.glow, t, 16),
        dim: mixHex(fromTriple.dim, toTriple.dim, t, 16),
        moving: blend.moving,
      };
    },

    reset(key: PhaseAccentKey = "idle") {
      currentKey = key;
      fromTriple = PHASE_ACCENTS[key];
      toTriple = PHASE_ACCENTS[key];
      blend.set(1);
    },
  };
}

/** Build a `tui` Theme aligned with the Modern obsidian palette. */
export function createModernTuiTheme(accentHex: `#${string}` = "#3b82f6"): Theme {
  return {
    primary: { fg: accentHex, bold: true },
    success: { fg: MODERN_PALETTE.success },
    destructive: { fg: MODERN_PALETTE.error },
    muted: { fg: MODERN_PALETTE.muted },
    highlight: { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevatedHover, bold: true },
    selected: { fg: accentHex, bold: true },
    code: { fg: MODERN_PALETTE.codeInk, bg: MODERN_PALETTE.codeBg },
    link: { fg: "#60a5fa", underline: true },
    heading: { fg: MODERN_PALETTE.ink, bold: true },
    border: { fg: MODERN_PALETTE.border },
    match: { fg: "#fbbf24", bold: true },
  };
}

/** Common style builders for crisp obsidian UI chrome. */
export const modernStyles = {
  canvas: { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.canvas } satisfies StyleInput,
  surface: { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.surface } satisfies StyleInput,
  elevated: { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated } satisfies StyleInput,
  secondary: { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.canvas } satisfies StyleInput,
  muted: { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.canvas } satisfies StyleInput,
  surfaceSecondary: {
    fg: MODERN_PALETTE.secondary,
    bg: MODERN_PALETTE.surface,
  } satisfies StyleInput,
  surfaceMuted: { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface } satisfies StyleInput,
  elevatedSecondary: {
    fg: MODERN_PALETTE.secondary,
    bg: MODERN_PALETTE.elevated,
  } satisfies StyleInput,
  elevatedMuted: { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.elevated } satisfies StyleInput,
  hairline: { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.canvas } satisfies StyleInput,
};
