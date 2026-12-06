import {
  createSpring,
  createTransition,
  easeInOut,
  easeOut,
  type Frame,
  type Spring,
  type SpringOptions,
  type Transition,
  type TransitionOptions,
} from "tui";

export { createSpring, createTransition, easeInOut, easeOut };

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/** Parse a `#rrggbb` or `#rgb` hex color string into a 24-bit integer `0xrrggbb`. */
export function hexToRgbInt(hex: string): number {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] ?? "0", 16);
    const g = Number.parseInt(clean[1] ?? "0", 16);
    const b = Number.parseInt(clean[2] ?? "0", 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
      return 0;
    }
    return (((r << 4) | r) << 16) | (((g << 4) | g) << 8) | ((b << 4) | b);
  }
  if (clean.length !== 6) {
    return 0;
  }
  const parsed = Number.parseInt(clean, 16);
  return Number.isNaN(parsed) ? 0 : parsed & 0xffffff;
}

/** Format a 24-bit integer `0xrrggbb` as a lowercase `#rrggbb` hex color string. */
export function rgbIntToHex(rgbInt: number): `#${string}` {
  const clamped = Math.max(0, Math.min(0xffffff, Math.round(rgbInt))) & 0xffffff;
  return `#${clamped.toString(16).padStart(6, "0")}`;
}

/** Linearly interpolate two 24-bit RGB integers (`0xrrggbb`) by `t` in `[0, 1]`. */
export function lerpRgb(from: number, to: number, t: number): number {
  const k = clamp01(t);
  const fr = (from >> 16) & 0xff;
  const fg = (from >> 8) & 0xff;
  const fb = from & 0xff;
  const tr = (to >> 16) & 0xff;
  const tg = (to >> 8) & 0xff;
  const tb = to & 0xff;
  const r = Math.round(fr + (tr - fr) * k);
  const g = Math.round(fg + (tg - fg) * k);
  const b = Math.round(fb + (tb - fb) * k);
  return (r << 16) | (g << 8) | b;
}

/**
 * Mix two hex colors with optional quantization into `steps` discrete buckets.
 * Quantizing fades (e.g., `steps = 16`) keeps `tui`'s style table small during
 * animated token blooms and cross-fades.
 */
export function mixHex(from: string, to: string, t: number, steps?: number): `#${string}` {
  const clamped = clamp01(t);
  const stepped =
    steps !== undefined && steps > 1 ? Math.round(clamped * (steps - 1)) / (steps - 1) : clamped;
  return rgbIntToHex(lerpRgb(hexToRgbInt(from), hexToRgbInt(to), stepped));
}

/** Smoothly rolling numeric odometer built on `tui`'s `createTransition`. */
export interface AnimatedNumber {
  readonly value: number;
  readonly target: number;
  readonly moving: boolean;
  to(target: number): void;
  set(value: number): void;
  update(frame: Frame): number;
  rounded(frame: Frame): number;
}

/** Create an animated numeric counter (for rolling token/cost/percent odometers). */
export function createAnimatedNumber(
  initial = 0,
  options: TransitionOptions = { duration: 240, easing: easeOut },
): AnimatedNumber {
  const transition: Transition = createTransition(initial, options);
  return {
    get value() {
      return transition.value;
    },
    get target() {
      return transition.target;
    },
    get moving() {
      return transition.moving;
    },
    to(target: number) {
      if (target !== transition.target) {
        transition.to(target);
      }
    },
    set(value: number) {
      transition.set(value);
    },
    update(frame: Frame) {
      return transition.update(frame);
    },
    rounded(frame: Frame) {
      return Math.round(transition.update(frame));
    },
  };
}

/** Spring-driven accordion for expandable tool cards, thinking blocks, and drawers. */
export interface Accordion {
  readonly expanded: boolean;
  readonly progress: number;
  readonly moving: boolean;
  setExpanded(expanded: boolean): void;
  toggle(): boolean;
  update(frame: Frame): number;
  heightFor(maxHeight: number, frame: Frame): number;
}

/** Create a spring-animated accordion whose progress moves smoothly between 0 and 1. */
export function createAccordion(
  initiallyExpanded = false,
  options: SpringOptions = { stiffness: 220, damping: 26, precision: 0.005 },
): Accordion {
  let expanded = initiallyExpanded;
  const spring: Spring = createSpring(initiallyExpanded ? 1 : 0, options);

  return {
    get expanded() {
      return expanded;
    },
    get progress() {
      return clamp01(spring.value);
    },
    get moving() {
      return spring.moving;
    },
    setExpanded(next: boolean) {
      expanded = next;
      spring.to(next ? 1 : 0);
    },
    toggle() {
      expanded = !expanded;
      spring.to(expanded ? 1 : 0);
      return expanded;
    },
    update(frame: Frame) {
      return clamp01(spring.update(frame));
    },
    heightFor(maxHeight: number, frame: Frame) {
      if (maxHeight <= 0) {
        return 0;
      }
      return Math.round(clamp01(spring.update(frame)) * maxHeight);
    },
  };
}

/** Damped peak-hold audio meter for Voice.exe VU bars and Modern voice waves. */
export interface PeakHold {
  readonly level: number;
  readonly peak: number;
  update(nextLevel: number, dtMs: number): { level: number; peak: number };
  reset(): void;
}

export interface PeakHoldOptions {
  /** Time in ms to hold a peak before gravity decay begins (default: 450). */
  holdMs?: number;
  /** Peak decay speed in normalized units per second (default: 0.9). */
  decayPerSec?: number;
  /** Smoothing factor for instantaneous level falloff (default: 8 per second). */
  fallRate?: number;
}

/** Create a damped peak-hold meter with hold time and smooth gravity decay. */
export function createPeakHold(options: PeakHoldOptions = {}): PeakHold {
  const holdMs = options.holdMs ?? 450;
  const decayPerSec = options.decayPerSec ?? 0.9;
  const fallRate = options.fallRate ?? 8;

  let currentLevel = 0;
  let currentPeak = 0;
  let holdRemainingMs = 0;

  return {
    get level() {
      return currentLevel;
    },
    get peak() {
      return currentPeak;
    },
    update(nextLevel: number, dtMs: number) {
      const clamped = clamp01(nextLevel);
      const dtSec = Math.max(0, dtMs) / 1000;

      if (clamped >= currentLevel) {
        currentLevel = clamped;
      } else {
        const drop = Math.min(currentLevel - clamped, fallRate * dtSec);
        currentLevel = Math.max(clamped, currentLevel - drop);
      }

      if (clamped >= currentPeak) {
        currentPeak = clamped;
        holdRemainingMs = holdMs;
      } else {
        const elapsedMs = Math.max(0, dtMs);
        if (holdRemainingMs >= elapsedMs) {
          holdRemainingMs -= elapsedMs;
        } else {
          const decaySec = (elapsedMs - holdRemainingMs) / 1000;
          holdRemainingMs = 0;
          currentPeak = Math.max(currentLevel, currentPeak - decayPerSec * decaySec);
        }
      }

      return { level: currentLevel, peak: currentPeak };
    },
    reset() {
      currentLevel = 0;
      currentPeak = 0;
      holdRemainingMs = 0;
    },
  };
}

/**
 * Compute eased bloom progress in `[0, 1]` for a newly arrived streaming token.
 * `0` means brand-new (full accent highlight), `1` means fully settled into body text.
 */
export function tokenBloomProgress(chunkAt: number, now: number, durationMs = 360): number {
  if (durationMs <= 0) {
    return 1;
  }
  const elapsed = now - chunkAt;
  if (elapsed <= 0) {
    return 0;
  }
  if (elapsed >= durationMs) {
    return 1;
  }
  return easeOut(elapsed / durationMs);
}
