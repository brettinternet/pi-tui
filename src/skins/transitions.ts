import { drawShader, paint, type Rect, rgb, text } from "tui";
import type { Skin, SkinId, SkinRenderContext } from "../state/types.ts";
import { hexToRgbFloat, MODERN_PALETTE } from "./modern/theme.ts";
import { WIN95 } from "./win95/palette.ts";

/** Default transition durations in milliseconds. */
export const CRT_TRANSITION_MS = 420;
export const LIQUID_TRANSITION_MS = 380;

const CRT_BLACK = "#05070a";
const CRT_SCANLINE = "#0d1612";
const CRT_PHOSPHOR_DIM = "#1b7a46";
const CRT_PHOSPHOR = "#3dff8b";
const CRT_CORE = "#effff5";

const [OBS_R, OBS_G, OBS_B] = hexToRgbFloat(MODERN_PALETTE.canvas);
const [, CYAN_G, CYAN_B] = hexToRgbFloat("#38bdf8");
const [INDIGO_R, , INDIGO_B] = hexToRgbFloat("#818cf8");
const [MINT_R, MINT_G] = hexToRgbFloat("#34d399");
const [TEAL_R, TEAL_G, TEAL_B] = hexToRgbFloat(WIN95.desktopTeal);

/** 4x4 Bayer ordered dithering threshold matrix normalized to [0, 1). */
const BAYER_4X4 = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16],
] as const;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - (1 - c) ** 3;
}

function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function bayerThreshold(x: number, y: number): number {
  const row = BAYER_4X4[((y % 4) + 4) % 4];
  return row ? (row[((x % 4) + 4) % 4] ?? 0.5) : 0.5;
}

/** Direction / visual style of an active skin transition. */
export type TransitionKind = "crt-to-win95" | "liquid-to-modern";

interface ActiveTransition {
  fromSkin: Skin;
  toSkin: Skin;
  kind: TransitionKind;
  durationMs: number;
  startedAt: number | null;
  progress: number;
  onComplete?: (fromSkin: Skin) => void;
}

/**
 * Renders signature animated transitions when hot-swapping between skins:
 * - Into `win95`: classic CRT horizontal-collapse + bright phosphor center dot flash -> Win95 teal reveal (~420ms).
 * - Into `modern`: sleek Bayer-dithered diagonal aurora / liquid dissolve wipe via `drawShader` (~380ms).
 *
 * Calls `frame.animate()` ONLY while a transition is active (zero overhead at rest).
 */
export class SkinTransitionController {
  private active: ActiveTransition | null = null;

  /** Begin an animated transition from `fromSkin` to `toSkin`. */
  start(
    fromSkin: Skin,
    toSkin: Skin,
    options: { durationMs?: number; onComplete?: (retiredSkin: Skin) => void } = {},
  ): void {
    // Finish any prior in-flight transition cleanly so retired skins are never leaked
    if (this.active) {
      const prev = this.active;
      this.active = null;
      prev.onComplete?.(prev.fromSkin);
    }

    const kind: TransitionKind = toSkin.id === "win95" ? "crt-to-win95" : "liquid-to-modern";
    const durationMs =
      options.durationMs ?? (kind === "crt-to-win95" ? CRT_TRANSITION_MS : LIQUID_TRANSITION_MS);

    this.active = {
      fromSkin,
      toSkin,
      kind,
      durationMs: Math.max(16, durationMs),
      startedAt: null,
      progress: 0,
      onComplete: options.onComplete,
    };
  }

  /** Whether a live skin transition is currently in progress. */
  isTransitioning(): boolean {
    return this.active !== null;
  }

  /** Normalized progress [0, 1] of the active transition, or 1 if idle. */
  getProgress(): number {
    return this.active ? this.active.progress : 1;
  }

  /** Visual style of the active transition, or null at rest. */
  getKind(): TransitionKind | null {
    return this.active ? this.active.kind : null;
  }

  /** Target skin id of the active transition, or null at rest. */
  getTargetSkinId(): SkinId | null {
    return this.active ? this.active.toSkin.id : null;
  }

  /** Cancel an in-flight transition immediately and notify cleanup callback. */
  cancel(): void {
    if (!this.active) {
      return;
    }
    const prev = this.active;
    this.active = null;
    prev.onComplete?.(prev.fromSkin);
  }

  /**
   * Render either the settled `activeSkin` (zero overhead) or the active transition frame.
   * Requests `frame.animate()` strictly while the transition is in flight.
   */
  render(ctx: SkinRenderContext, activeSkin: Skin): void {
    const tr = this.active;
    if (!tr) {
      activeSkin.render(ctx);
      return;
    }

    const { frame } = ctx;
    if (tr.startedAt === null) {
      tr.startedAt = frame.time;
    }

    const elapsed = Math.max(0, frame.time - tr.startedAt);
    const progress = clamp01(elapsed / tr.durationMs);
    tr.progress = progress;

    if (progress >= 1) {
      this.active = null;
      tr.onComplete?.(tr.fromSkin);
      activeSkin.render(ctx);
      return;
    }

    if (tr.kind === "crt-to-win95") {
      this.renderCrtToWin95(ctx, tr, progress);
    } else {
      this.renderLiquidToModern(ctx, tr, progress);
    }

    frame.animate();
  }

  /**
   * Switching into `win95`:
   * 1. [0.00 - 0.44]: CRT vertical shutter collapse of outgoing skin into a bright phosphor scanline
   * 2. [0.44 - 0.66]: Horizontal beam collapse into a bright glowing phosphor center dot flash
   * 3. [0.66 - 1.00]: Win95 desktop aperture reveal with subtle phosphor edge glow
   */
  private renderCrtToWin95(ctx: SkinRenderContext, tr: ActiveTransition, progress: number): void {
    const { frame } = ctx;
    const { x: rx, y: ry, columns, rows } = frame.rect;
    if (columns < 4 || rows < 3) {
      tr.toSkin.render(ctx);
      return;
    }

    const midY = ry + Math.floor(rows / 2);
    const midX = rx + Math.floor(columns / 2);

    if (progress < 0.44) {
      // Phase 1: Vertical CRT collapse over the outgoing skin
      tr.fromSkin.render(ctx);
      const t = easeInOutCubic(progress / 0.44);
      const halfOpen = Math.max(0, Math.round(((rows - 1) / 2) * (1 - t)));
      const topShutterRows = Math.max(0, midY - halfOpen - ry);
      const bottomStartY = Math.min(ry + rows, midY + halfOpen + 1);
      const bottomShutterRows = Math.max(0, ry + rows - bottomStartY);

      if (topShutterRows > 0) {
        paint(frame, { x: rx, y: ry, columns, rows: topShutterRows }, { bg: CRT_BLACK });
      }
      if (bottomShutterRows > 0) {
        paint(
          frame,
          { x: rx, y: bottomStartY, columns, rows: bottomShutterRows },
          { bg: CRT_BLACK },
        );
      }

      // Glowing horizontal compression edges
      const edgeGlyph = t > 0.72 ? "━" : "─";
      const edgeFg = t > 0.72 ? CRT_CORE : CRT_PHOSPHOR;
      const lineStr = edgeGlyph.repeat(columns);
      if (halfOpen > 0) {
        text(
          frame,
          rx,
          Math.max(ry, midY - halfOpen),
          lineStr,
          { fg: edgeFg, bg: CRT_SCANLINE, bold: true },
          frame.rect,
        );
        text(
          frame,
          rx,
          Math.min(ry + rows - 1, midY + halfOpen),
          lineStr,
          { fg: edgeFg, bg: CRT_SCANLINE, bold: true },
          frame.rect,
        );
      } else {
        text(
          frame,
          rx,
          midY,
          "━".repeat(columns),
          { fg: CRT_CORE, bg: CRT_PHOSPHOR_DIM, bold: true },
          frame.rect,
        );
      }
      return;
    }

    if (progress < 0.66) {
      // Phase 2: Horizontal collapse into glowing phosphor center dot flash
      paint(frame, frame.rect, { fg: CRT_PHOSPHOR, bg: CRT_BLACK });
      const t = easeInOutCubic((progress - 0.44) / 0.22);
      const halfBeam = Math.max(0, Math.round((columns / 2) * (1 - t)));

      if (halfBeam >= 2) {
        const startX = Math.max(rx, midX - halfBeam);
        const beamW = Math.min(columns, halfBeam * 2 + 1);
        text(
          frame,
          startX,
          midY,
          "━".repeat(beamW),
          { fg: CRT_PHOSPHOR, bg: CRT_BLACK, bold: true },
          frame.rect,
        );
      }

      // Bright phosphor center dot + halo
      const halo = t < 0.75 ? "─●─" : "✦";
      const haloX = Math.max(rx, midX - Math.floor(halo.length / 2));
      text(
        frame,
        haloX,
        midY,
        halo,
        { fg: CRT_CORE, bg: t < 0.8 ? CRT_PHOSPHOR_DIM : CRT_BLACK, bold: true },
        frame.rect,
      );
      return;
    }

    // Phase 3: Win95 teal reveal expanding from center
    tr.toSkin.render(ctx);
    const t = easeOutCubic((progress - 0.66) / 0.34);
    const openHalfRows = Math.ceil((rows / 2) * t);
    const topMaskRows = Math.max(0, midY - openHalfRows - ry);
    const bottomMaskStart = Math.min(ry + rows, midY + openHalfRows + 1);
    const bottomMaskRows = Math.max(0, ry + rows - bottomMaskStart);

    if (topMaskRows > 0) {
      paint(frame, { x: rx, y: ry, columns, rows: topMaskRows }, { bg: WIN95.desktopTeal });
      text(
        frame,
        rx,
        ry + topMaskRows - 1,
        "▀".repeat(columns),
        { fg: CRT_PHOSPHOR, bg: WIN95.desktopTeal },
        frame.rect,
      );
    }
    if (bottomMaskRows > 0) {
      paint(
        frame,
        { x: rx, y: bottomMaskStart, columns, rows: bottomMaskRows },
        { bg: WIN95.desktopTeal },
      );
      text(
        frame,
        rx,
        bottomMaskStart,
        "▄".repeat(columns),
        { fg: CRT_PHOSPHOR, bg: WIN95.desktopTeal },
        frame.rect,
      );
    }
  }

  /**
   * Switching into `modern`:
   * Diagonal Bayer-dithered aurora / liquid dissolve wipe using `drawShader`:
   * - [0.00 - 0.50]: Liquid aurora curtain sweeps diagonally across outgoing skin
   * - [0.50 - 1.00]: Aurora curtain recedes diagonally to reveal Modern obsidian canvas
   */
  private renderLiquidToModern(
    ctx: SkinRenderContext,
    tr: ActiveTransition,
    progress: number,
  ): void {
    const { frame } = ctx;
    const { x: rx, y: ry, columns, rows } = frame.rect;
    if (columns < 4 || rows < 3) {
      tr.toSkin.render(ctx);
      return;
    }

    const firstHalf = progress < 0.5;
    if (firstHalf) {
      tr.fromSkin.render(ctx);
    } else {
      tr.toSkin.render(ctx);
    }

    const phaseT = firstHalf
      ? easeInOutCubic(progress / 0.5)
      : easeInOutCubic((progress - 0.5) / 0.5);
    const skewCols = Math.min(24, Math.max(6, Math.floor(columns * 0.22)));
    const bandWidth = Math.max(6, Math.min(18, Math.floor(columns * 0.16)));

    for (let rowOffset = 0; rowOffset < rows; rowOffset++) {
      const y = ry + rowOffset;
      const v = rows > 1 ? rowOffset / (rows - 1) : 0;
      // Diagonal front position with subtle liquid ripple
      const ripple = Math.sin(v * Math.PI * 3 + progress * Math.PI * 4) * 2.2;
      const frontCol = Math.round(
        lerp(-skewCols, columns + skewCols, phaseT) - v * skewCols + ripple,
      );

      let stripX: number;
      let stripCols: number;
      if (firstHalf) {
        // Cover left side [0 .. frontCol] with Bayer-dithered aurora liquid
        stripX = rx;
        stripCols = Math.max(0, Math.min(columns, frontCol));
      } else {
        // Cover remaining right side [frontCol .. columns] while Modern reveals on the left
        const clampedStart = Math.max(0, Math.min(columns, frontCol));
        stripX = rx + clampedStart;
        stripCols = Math.max(0, columns - clampedStart);
      }

      if (stripCols <= 0) {
        continue;
      }

      const stripRect: Rect = { x: stripX, y, columns: stripCols, rows: 1 };
      const globalRow = rowOffset;

      drawShader(frame, stripRect, (lx, ly, time) => {
        const gx = stripX - rx + lx;
        const py = globalRow * 2 + ly;
        const distToEdge = firstHalf ? Math.max(0, frontCol - gx) : Math.max(0, gx - frontCol);
        const edgeGlow = Math.exp(-(distToEdge * distToEdge) / (bandWidth * bandWidth * 0.45));
        const dither = bayerThreshold(gx, py);
        const wave = 0.5 + 0.5 * Math.sin(gx * 0.14 - py * 0.09 + time * 4.5);

        // Blend from obsidian canvas core -> indigo/cyan/mint aurora crest
        const auroraMix = clamp01(edgeGlow * 0.92 + (wave > dither ? 0.16 : 0.04));
        const tealTint = firstHalf ? clamp01((1 - phaseT) * 0.22 * edgeGlow) : 0;

        let r = lerp(OBS_R, INDIGO_R, auroraMix * 0.55);
        let g = lerp(OBS_G, CYAN_G, auroraMix * 0.65);
        let b = lerp(OBS_B, CYAN_B, auroraMix * 0.85);

        // Specular mint highlight on the leading liquid crest
        const crest = edgeGlow > dither * 0.85 ? edgeGlow * 0.55 : 0;
        r = lerp(r, MINT_R, crest * 0.45);
        g = lerp(g, MINT_G, crest * 0.65);
        b = lerp(b, INDIGO_B, crest * 0.35);

        if (tealTint > 0) {
          r = lerp(r, TEAL_R, tealTint);
          g = lerp(g, TEAL_G, tealTint);
          b = lerp(b, TEAL_B, tealTint);
        }

        return rgb(r, g, b);
      });
    }
  }
}
