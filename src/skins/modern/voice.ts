import {
  createCanvas,
  drawCanvas,
  drawShader,
  type Frame,
  paint,
  type Rect,
  rgb,
  text,
  truncate,
  widthOf,
} from "tui";
import {
  createPeakHold,
  createSpring,
  createTransition,
  easeOut,
  hexToRgbInt,
  mixHex,
  tokenBloomProgress,
} from "../../state/motion.ts";
import type { AppState, LivePhase } from "../../state/types.ts";
import { hexToRgbFloat, MODERN_PALETTE, rectContains } from "./theme.ts";

const [SURF_R, SURF_G, SURF_B] = hexToRgbFloat(MODERN_PALETTE.surface);
const [CYAN_R, CYAN_G, CYAN_B] = hexToRgbFloat(MODERN_PALETTE.voiceInput);
const [AMBER_R, AMBER_G, AMBER_B] = hexToRgbFloat(MODERN_PALETTE.voiceOutput);
const [VIOLET_R, VIOLET_G, VIOLET_B] = hexToRgbFloat(MODERN_PALETTE.voiceOutputViolet);

const COLOR_CYAN = hexToRgbInt(MODERN_PALETTE.voiceInput);
const COLOR_AMBER = hexToRgbInt(MODERN_PALETTE.voiceOutput);
const COLOR_VIOLET = hexToRgbInt(MODERN_PALETTE.voiceOutputViolet);
const COLOR_MUTED_LINE = hexToRgbInt(MODERN_PALETTE.subtle);

export const VOICE_SURFACE_ROWS = 5;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function statusBadgeFor(
  phase: LivePhase,
  muted: boolean,
): { icon: string; label: string; color: `#${string}` } {
  if (muted || phase === "muted") {
    return { icon: "◌", label: "MUTED", color: MODERN_PALETTE.muted };
  }
  switch (phase) {
    case "listening":
      return { icon: "●", label: "LISTENING", color: MODERN_PALETTE.success };
    case "speaking":
      return { icon: "◉", label: "SPEAKING", color: MODERN_PALETTE.voiceOutput };
    case "thinking":
      return { icon: "◐", label: "THINKING", color: MODERN_PALETTE.voiceOutputViolet };
    case "working":
      return { icon: "◈", label: "WORKING", color: MODERN_PALETTE.voiceInput };
    case "connecting":
      return { icon: "◌", label: "CONNECTING", color: MODERN_PALETTE.info };
    case "error":
      return { icon: "✕", label: "ERROR", color: MODERN_PALETTE.error };
    case "inactive":
      return { icon: "○", label: "VOICE", color: MODERN_PALETTE.muted };
  }
}

export interface VoiceHitTargets {
  muteRect: Rect | null;
  stopRect: Rect | null;
}

/** Dual-channel braille + shader voice surface for pi-live. */
export interface VoiceSurface {
  /** Update the composer<->voice morph spring and return progress in `[0, 1]`. */
  updateMorph(frame: Frame, active: boolean): number;
  /** Render the voice surface into `rect` (up to 5 rows). */
  render(frame: Frame, rect: Rect, state: Readonly<AppState>): VoiceHitTargets;
  reset(): void;
}

export function createVoiceSurface(): VoiceSurface {
  const morphSpring = createSpring(0, { stiffness: 210, damping: 24, precision: 0.005 });
  const muteDamp = createTransition(1, { duration: 220, easing: easeOut });
  const inputHold = createPeakHold({ holdMs: 320, decayPerSec: 1.2, fallRate: 6 });
  const outputHold = createPeakHold({ holdMs: 320, decayPerSec: 1.2, fallRate: 6 });
  const canvas = createCanvas("braille");

  let lastCaptionId = "";
  let lastCaptionText = "";
  let captionSeenAt = 0;

  return {
    updateMorph(frame, active) {
      const target = active ? 1 : 0;
      if (morphSpring.target !== target) {
        morphSpring.to(target);
      }
      return clamp01(morphSpring.update(frame));
    },

    render(frame, rect, state) {
      const hits: VoiceHitTargets = { muteRect: null, stopRect: null };
      if (rect.columns <= 0 || rect.rows <= 0) {
        return hits;
      }

      const live = state.live;
      paint(frame, rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.surface });

      // Smoothly damp input wave to 0 when muted
      const muteTarget = live.muted ? 0 : 1;
      if (muteDamp.target !== muteTarget) {
        muteDamp.to(muteTarget);
      }
      const unmutedFactor = clamp01(muteDamp.update(frame));

      const dtMs = Math.max(0, Math.min(100, frame.delta || 16));
      const inMeters = inputHold.update(live.muted ? 0 : live.inputLevel, dtMs);
      const outMeters = outputHold.update(live.outputLevel, dtMs);

      if (live.active || morphSpring.moving || muteDamp.moving) {
        frame.animate();
      }

      // Row 0: Minimal status badge + hints
      const badge = statusBadgeFor(live.phase, live.muted);
      const badgeText = ` ${badge.icon} ${badge.label}`;
      const cursorX = text(
        frame,
        rect.x,
        rect.y,
        badgeText,
        { fg: badge.color, bg: MODERN_PALETTE.surface, bold: true },
        rect,
      );

      const statusExtra = live.error
        ? ` · ${live.error}`
        : live.workStatus
          ? ` · ${live.workStatus}`
          : "";
      if (statusExtra.length > 0 && cursorX < rect.x + rect.columns - 24) {
        const maxExtra = Math.max(0, rect.x + rect.columns - 24 - cursorX);
        text(
          frame,
          cursorX,
          rect.y,
          truncate(statusExtra, maxExtra),
          {
            fg: live.error ? MODERN_PALETTE.error : MODERN_PALETTE.secondary,
            bg: MODERN_PALETTE.surface,
          },
          rect,
        );
      }

      // Right-aligned interactive hints
      const muteLabel = live.muted ? "Space unmute" : "Space mute";
      const stopLabel = "Esc stop";
      const sepLabel = " · ";
      const totalHintW = widthOf(muteLabel) + widthOf(sepLabel) + widthOf(stopLabel) + 1;
      if (rect.columns > totalHintW + widthOf(badgeText) + 2) {
        const hintX = rect.x + rect.columns - totalHintW;
        const muteHovered = rectContains(
          { x: hintX, y: rect.y, columns: widthOf(muteLabel), rows: 1 },
          frame.pointer.x,
          frame.pointer.y,
        );
        const stopX = hintX + widthOf(muteLabel) + widthOf(sepLabel);
        const stopHovered = rectContains(
          { x: stopX, y: rect.y, columns: widthOf(stopLabel), rows: 1 },
          frame.pointer.x,
          frame.pointer.y,
        );

        text(
          frame,
          hintX,
          rect.y,
          muteLabel,
          {
            fg: muteHovered ? MODERN_PALETTE.ink : MODERN_PALETTE.muted,
            bg: MODERN_PALETTE.surface,
          },
          rect,
        );
        text(
          frame,
          hintX + widthOf(muteLabel),
          rect.y,
          sepLabel,
          { fg: MODERN_PALETTE.subtle, bg: MODERN_PALETTE.surface },
          rect,
        );
        text(
          frame,
          stopX,
          rect.y,
          stopLabel,
          {
            fg: stopHovered ? MODERN_PALETTE.error : MODERN_PALETTE.muted,
            bg: MODERN_PALETTE.surface,
          },
          rect,
        );

        hits.muteRect = { x: hintX, y: rect.y, columns: widthOf(muteLabel), rows: 1 };
        hits.stopRect = { x: stopX, y: rect.y, columns: widthOf(stopLabel), rows: 1 };
      }

      if (rect.rows < 2) {
        return hits;
      }

      // Middle rows (up to 3 rows): aurora shader backdrop + high-res braille dual-channel wave
      const waveRows = Math.max(1, Math.min(3, rect.rows - (rect.rows >= 5 ? 2 : 1)));
      const waveRect: Rect = {
        x: rect.x + 1,
        y: rect.y + 1,
        columns: Math.max(1, rect.columns - 2),
        rows: waveRows,
      };

      const t = frame.time / 1000;
      const inAmp = clamp01(inMeters.level * unmutedFactor);
      const outAmp = clamp01(outMeters.level);
      const pointerInWave = rectContains(waveRect, frame.pointer.x, frame.pointer.y);
      const pointerU = pointerInWave
        ? (frame.pointer.x - waveRect.x) / Math.max(1, waveRect.columns - 1)
        : -1;

      // 1. Subtle Bayer-dithered aurora backdrop
      drawShader(frame, waveRect, (x, y, time) => {
        const u = x / Math.max(1, waveRect.columns - 1);
        const v = y / Math.max(1, waveRect.rows * 2 - 1);
        const verticalBell = Math.exp(-(((v - 0.5) * 2.4) ** 2));
        const leftGlow = Math.exp(-u * 2.1) * (0.08 + 0.32 * inAmp) * verticalBell;
        const rightGlow = Math.exp(-(1 - u) * 2.1) * (0.08 + 0.32 * outAmp) * verticalBell;
        const shimmer = 0.8 + 0.2 * Math.sin(u * 9 - time * 2.4);

        let ripple = 0;
        if (pointerU >= 0) {
          const dist = Math.abs(u - pointerU);
          ripple =
            Math.exp(-dist * dist * 55) * (0.5 + 0.5 * Math.sin(dist * 40 - time * 8)) * 0.22;
        }

        const r =
          SURF_R +
          (CYAN_R - SURF_R) * leftGlow * shimmer +
          (AMBER_R - SURF_R) * rightGlow * 0.75 * shimmer +
          (VIOLET_R - SURF_R) * (rightGlow * 0.35 + ripple);
        const g =
          SURF_G +
          (CYAN_G - SURF_G) * leftGlow * shimmer +
          (AMBER_G - SURF_G) * rightGlow * 0.75 * shimmer +
          (VIOLET_G - SURF_G) * (rightGlow * 0.35 + ripple);
        const b =
          SURF_B +
          (CYAN_B - SURF_B) * leftGlow * shimmer +
          (AMBER_B - SURF_B) * rightGlow * 0.75 * shimmer +
          (VIOLET_B - SURF_B) * (rightGlow * 0.35 + ripple);

        return rgb(r, g, b);
      });

      // 2. High-res braille multi-harmonic wave
      canvas.resize(waveRect.columns, waveRect.rows);
      canvas.clear();
      const pw = canvas.width;
      const ph = canvas.height;
      const midY = (ph - 1) / 2;
      const maxAmp = Math.max(1, midY - 0.5);

      const isFlatMuted = live.muted && unmutedFactor < 0.02 && outAmp < 0.02;

      if (isFlatMuted) {
        // Crisp damped flat horizon line when muted
        canvas.line(0, Math.round(midY), pw - 1, Math.round(midY), COLOR_MUTED_LINE);
      } else {
        // Gentle idle breathing baseline so wave feels alive even in quiet listening
        const baseBreath = (live.muted ? 0 : 0.07) * unmutedFactor;
        const effIn = Math.max(baseBreath, inAmp);
        const effOut = Math.max(live.phase === "speaking" ? 0.14 : 0.04, outAmp);

        let prevInY = Math.round(midY);
        let prevOutY = Math.round(midY);
        let prevHarmY = Math.round(midY);

        for (let px = 0; px < pw; px++) {
          const u = pw > 1 ? px / (pw - 1) : 0;
          // Spatial envelopes: input enters from left, output enters from right
          const leftEnv = Math.exp(-u * 1.65) * (0.35 + 0.65 * Math.sin(u * Math.PI));
          const rightEnv = Math.exp(-(1 - u) * 1.65) * (0.35 + 0.65 * Math.sin(u * Math.PI));

          // Pointer ripple perturbation
          let rippleOffset = 0;
          if (pointerU >= 0) {
            const d = u - pointerU;
            rippleOffset = Math.exp(-d * d * 90) * Math.sin(d * 55 - t * 10) * 0.35;
          }

          // Input channel (cool cyan, from left)
          const inWave =
            (Math.sin(u * Math.PI * 5 - t * 6.2) * 0.65 +
              Math.sin(u * Math.PI * 11 - t * 9.8) * 0.35) *
              effIn *
              leftEnv +
            rippleOffset * 0.6;
          const inY = Math.max(0, Math.min(ph - 1, Math.round(midY + inWave * maxAmp)));

          // Output channel primary (warm amber, from right)
          const outWave =
            (Math.sin(u * Math.PI * 4.5 + t * 5.6) * 0.68 +
              Math.sin(u * Math.PI * 9.5 + t * 8.4) * 0.32) *
              effOut *
              rightEnv +
            rippleOffset * 0.4;
          const outY = Math.max(0, Math.min(ph - 1, Math.round(midY + outWave * maxAmp)));

          // Output channel secondary harmonic (violet overtone)
          const harmWave = Math.sin(u * Math.PI * 7.5 + t * 4.1 + 1.2) * effOut * rightEnv * 0.55;
          const harmY = Math.max(0, Math.min(ph - 1, Math.round(midY + harmWave * maxAmp)));

          if (px > 0) {
            if (effOut > 0.08) {
              canvas.line(px - 1, prevHarmY, px, harmY, COLOR_VIOLET);
            }
            if (effOut > 0.03) {
              canvas.line(px - 1, prevOutY, px, outY, COLOR_AMBER);
            }
            if (effIn > 0.02 || unmutedFactor > 0.02) {
              canvas.line(px - 1, prevInY, px, inY, COLOR_CYAN);
            }
          } else {
            canvas.set(px, inY, COLOR_CYAN);
            canvas.set(px, outY, COLOR_AMBER);
          }

          prevInY = inY;
          prevOutY = outY;
          prevHarmY = harmY;
        }
      }

      drawCanvas(frame, waveRect, canvas);

      // Bottom row: blooming live captions
      const captionRow = rect.y + rect.rows - 1;
      if (captionRow > waveRect.y + waveRect.rows - 1) {
        const latest = live.transcripts[live.transcripts.length - 1];
        if (latest) {
          if (latest.id !== lastCaptionId || latest.text !== lastCaptionText) {
            lastCaptionId = latest.id;
            lastCaptionText = latest.text;
            captionSeenAt = frame.time;
          }
          const bloom = tokenBloomProgress(captionSeenAt, frame.time, 340);
          const roleLabel =
            latest.role === "user" ? " You " : latest.role === "assistant" ? " Pi " : " Sys ";
          const roleColor =
            latest.role === "user"
              ? MODERN_PALETTE.voiceInput
              : latest.role === "assistant"
                ? MODERN_PALETTE.voiceOutput
                : MODERN_PALETTE.muted;
          const captionColor = mixHex(
            roleColor,
            latest.final ? MODERN_PALETTE.ink : MODERN_PALETTE.secondary,
            bloom,
            16,
          );

          const xAfterRole = text(
            frame,
            rect.x + 1,
            captionRow,
            roleLabel,
            { fg: roleColor, bg: MODERN_PALETTE.elevated, bold: true },
            rect,
          );
          const avail = Math.max(0, rect.x + rect.columns - 1 - (xAfterRole + 1));
          const displayCaption = truncate(latest.text.replace(/\s+/g, " ").trim(), avail);
          text(
            frame,
            xAfterRole + 1,
            captionRow,
            displayCaption,
            { fg: captionColor, bg: MODERN_PALETTE.surface, italic: !latest.final },
            rect,
          );
        } else {
          const idleHint = live.muted
            ? " Microphone muted — press Space to resume listening"
            : " Speak naturally — live captions appear here";
          text(
            frame,
            rect.x + 1,
            captionRow,
            truncate(idleHint, Math.max(0, rect.columns - 2)),
            { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface },
            rect,
          );
        }
      }

      return hits;
    },

    reset() {
      morphSpring.set(0);
      muteDamp.set(1);
      inputHold.reset();
      outputHold.reset();
      lastCaptionId = "";
      lastCaptionText = "";
      captionSeenAt = 0;
    },
  };
}
