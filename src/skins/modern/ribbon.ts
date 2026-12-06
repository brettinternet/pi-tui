import { drawShader, type Frame, type Rect, rgb, text } from "tui";
import { createTransition, easeOut } from "../../state/motion.ts";
import type { AppState } from "../../state/types.ts";
import { hexToRgbFloat, MODERN_PALETTE, type ResolvedAccent } from "./theme.ts";

const [BASE_R, BASE_G, BASE_B] = hexToRgbFloat(MODERN_PALETTE.canvas);
const [HAIR_R, HAIR_G, HAIR_B] = hexToRgbFloat(MODERN_PALETTE.border);

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function mixChannel(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 1-row Bayer-dithered telemetry aurora shader above the composer. */
export interface AuroraRibbon {
  render(frame: Frame, rect: Rect, state: Readonly<AppState>, accent: ResolvedAccent): void;
  reset(): void;
}

export function createAuroraRibbon(): AuroraRibbon {
  const activity = createTransition(0, { duration: 320, easing: easeOut });
  let scrollPhase = 0;

  return {
    render(frame, rect, state, accent) {
      if (rect.columns <= 0 || rect.rows <= 0) {
        return;
      }

      const isActive = state.phase !== "idle" || state.live.active;
      const target = isActive ? 1 : 0;
      if (activity.target !== target) {
        activity.to(target);
      }

      const blend = activity.update(frame);

      // Completely settled at rest -> crisp static 1px hairline, 0% CPU (no frame.animate)
      if (!isActive && blend <= 0.005 && !activity.moving) {
        const line = "─".repeat(rect.columns);
        text(
          frame,
          rect.x,
          rect.y,
          line,
          { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.canvas },
          rect,
        );
        return;
      }

      // Advance phase smoothly based on frame delta so velocity changes never jump
      const dtSec = Math.min(0.1, Math.max(0, frame.delta) / 1000);
      const tps = Math.max(0, state.metrics.tokensPerSec);
      const velocity =
        state.phase === "streaming"
          ? 2.2 + Math.min(8.5, tps * 0.09)
          : state.phase === "tool"
            ? 2.6 + Math.min(3, state.activeTools.length * 0.45)
            : state.phase === "compacting"
              ? 1.9
              : state.phase === "error" || state.phase === "retrying"
                ? 2.0
                : 1.1;
      scrollPhase += dtSec * velocity;

      // Request next frame while active or still dissolving back to hairline
      frame.animate();

      const [priR, priG, priB] = hexToRgbFloat(accent.primary);
      const [glowR, glowG, glowB] = hexToRgbFloat(accent.glow);
      const [dimR, dimG, dimB] = hexToRgbFloat(accent.dim);

      const cols = Math.max(1, rect.columns);
      const phase = state.phase;
      const toolCount = Math.max(1, Math.min(6, state.activeTools.length || 1));
      const compactionProgress = clamp01(state.compaction.progress);
      const voiceEnergy = clamp01(
        Math.max(state.live.inputLevel, state.live.outputLevel) * 0.85 + 0.15,
      );
      const phaseOffset = scrollPhase;

      drawShader(frame, { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }, (x, y, time) => {
        const u = x / cols;
        // Upper pixel (y === 0) is subtly brighter than lower pixel (y === 1) for a crisp specular edge
        const rowWeight = y === 0 ? 1.0 : 0.48;
        let intensity = 0;
        let highlight = 0;

        if (phase === "thinking") {
          // Slow deep-violet breathing wave
          const breath = 0.5 + 0.5 * Math.sin(time * 1.85);
          const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 3 - phaseOffset * 0.85);
          const shimmer = 0.5 + 0.5 * Math.sin(u * Math.PI * 7 + time * 1.1);
          intensity = (0.28 + 0.48 * breath) * (0.55 + 0.45 * wave);
          highlight = (wave * shimmer) ** 2 * breath * 0.8;
        } else if (phase === "streaming") {
          // Crisp electric-blue traveling light pulse scaled by tokens/sec
          const carrier = 0.5 + 0.5 * Math.sin(u * Math.PI * 2.5 - phaseOffset);
          const pulsePos = ((phaseOffset * 0.24) % 1.4) - 0.2;
          const dist = Math.abs(u - pulsePos);
          const comet = Math.exp(-dist * dist * 42);
          const wake = Math.exp(-Math.max(0, pulsePos - u) * 5.5) * (u <= pulsePos ? 0.5 : 0);
          intensity = clamp01(0.22 + 0.35 * carrier + 0.65 * comet + 0.3 * wake);
          highlight = clamp01(comet * 0.95 + carrier * 0.2);
        } else if (phase === "tool") {
          // Multi-node traveling pulse proportional to activeTools.length
          let nodeSum = 0;
          for (let i = 0; i < toolCount; i++) {
            const nodePos = (((phaseOffset * 0.18 + i / toolCount) % 1) + 1) % 1;
            const d = Math.min(Math.abs(u - nodePos), 1 - Math.abs(u - nodePos));
            nodeSum += Math.exp(-d * d * 75);
          }
          const ambient = 0.2 + 0.18 * Math.sin(u * Math.PI * 4 - phaseOffset * 0.7);
          intensity = clamp01(ambient + nodeSum * 0.75);
          highlight = clamp01(nodeSum * 0.9);
        } else if (phase === "compacting") {
          // Golden amber sweeping progress wave tracking compaction.progress
          const sweep = 0.5 + 0.5 * Math.sin(u * Math.PI * 5 - phaseOffset * 1.6);
          if (u <= compactionProgress) {
            intensity = 0.48 + 0.34 * sweep;
            const headDist = compactionProgress - u;
            highlight = headDist < 0.08 ? 1 - headDist / 0.08 : sweep * 0.35;
          } else {
            const lead = Math.exp(-(u - compactionProgress) * 18);
            intensity = 0.12 + 0.35 * lead;
            highlight = lead * 0.5;
          }
        } else if (phase === "error" || phase === "retrying") {
          // Soft coral pulse
          const pulse = 0.45 + 0.55 * Math.sin(time * 3.4);
          const ripple = 0.5 + 0.5 * Math.cos((u - 0.5) * Math.PI * 3.5);
          intensity = (0.25 + 0.55 * pulse) * (0.5 + 0.5 * ripple);
          highlight = pulse * ripple * 0.65;
        } else {
          // Active voice (live.active while phase === "idle")
          const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 4 + time * 2.2);
          intensity = (0.22 + 0.55 * voiceEnergy) * (0.55 + 0.45 * wave);
          highlight = wave * voiceEnergy * 0.65;
        }

        const k = clamp01(intensity * rowWeight);
        const h = clamp01(highlight * rowWeight);

        // Compose dim -> primary -> glow
        const activeR = mixChannel(mixChannel(dimR, priR, k), glowR, h);
        const activeG = mixChannel(mixChannel(dimG, priG, k), glowG, h);
        const activeB = mixChannel(mixChannel(dimB, priB, k), glowB, h);

        // Rest pixel: hairline on top half, canvas on bottom half
        const restR = y === 0 ? HAIR_R : BASE_R;
        const restG = y === 0 ? HAIR_G : BASE_G;
        const restB = y === 0 ? HAIR_B : BASE_B;

        return rgb(
          mixChannel(restR, activeR, blend),
          mixChannel(restG, activeG, blend),
          mixChannel(restB, activeB, blend),
        );
      });
    },

    reset() {
      activity.set(0);
      scrollPhase = 0;
    },
  };
}
