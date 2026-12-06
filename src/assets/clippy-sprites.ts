import { createSprite, type Paint, type Sprite } from "tui";

/** Animated pose states for the Pi 95 Clippy desktop assistant. */
export type ClippyPose =
  | "entrance"
  | "idle"
  | "thinking"
  | "search"
  | "write"
  | "bash"
  | "listening"
  | "speaking"
  | "confirm"
  | "error";

/** Direction Clippy's pupils look to track the mouse pointer or active UI. */
export type EyeDirection = "center" | "left" | "right" | "up" | "down";

/** Parameters selecting a specific Clippy animation frame. */
export interface ClippyFrameOptions {
  pose: ClippyPose;
  /** Monotonic animation tick (roughly ~6-10 Hz). */
  tick: number;
  /** Eye tracking direction. */
  eyeDir: EyeDirection;
  /** Force blink frame during idle. */
  blink?: boolean;
  /** Normalized audio/voice amplitude in [0, 1] for speaking/listening poses. */
  amplitude?: number;
  /** Half-cell vertical sub-pixel shift toggle for smooth micro-bobbing. */
  halfStep?: boolean;
}

// Metallic steel/silver palette + eye colors + vibrant prop accents.
const BASE_PALETTE: Record<string, Paint> = {
  // Paperclip wire shading (half-block & full-block metallic silver/steel)
  H: { char: "█", fg: "#f0f2f5" }, // bright specular highlight
  S: { char: "█", fg: "#b8c0cc" }, // primary silver body
  M: { char: "█", fg: "#647080" }, // mid steel shadow
  D: { char: "█", fg: "#1a1d24" }, // deep outline/shadow
  u: { char: "▀", fg: "#f0f2f5", bg: "#647080" }, // upper highlight / lower steel
  d: { char: "▄", fg: "#647080", bg: "#b8c0cc" }, // upper silver / lower steel
  t: { char: "▀", fg: "#b8c0cc" }, // top half silver
  b: { char: "▄", fg: "#b8c0cc" }, // bottom half silver
  T: { char: "▀", fg: "#f0f2f5" }, // top half highlight
  B: { char: "▄", fg: "#647080" }, // bottom half shadow
  l: { char: "▌", fg: "#b8c0cc" }, // left half silver
  r: { char: "▐", fg: "#647080" }, // right half steel
  L: { char: "▌", fg: "#f0f2f5" }, // left half highlight
  R: { char: "▐", fg: "#b8c0cc" }, // right half silver

  // Eyes (bright white sclera + crisp black pupils + expressive brows)
  W: { char: "█", fg: "#ffffff", bg: "#ffffff" }, // white sclera
  P: { char: "▄", fg: "#000000", bg: "#ffffff" }, // center/down pupil
  U: { char: "▀", fg: "#000000", bg: "#ffffff" }, // up pupil
  Q: { char: "▌", fg: "#000000", bg: "#ffffff" }, // left pupil
  E: { char: "▐", fg: "#000000", bg: "#ffffff" }, // right pupil
  k: { char: "▄", fg: "#1a1d24", bg: "#b8c0cc" }, // closed blink lid
  e: { char: "▀", fg: "#1a1d24" }, // eyebrow

  // Thinking lightbulb
  Y: { char: "█", fg: "#ffee44" }, // bright bulb yellow
  y: { char: "▀", fg: "#ffffaa" }, // bulb glow
  g: { char: "▄", fg: "#9aa4b2" }, // bulb screw base

  // Magnifying glass (search)
  C: { char: "█", fg: "#44e5ff" }, // cyan lens
  c: { char: "▀", fg: "#a8f4ff", bg: "#44e5ff" }, // lens glint
  h: { char: "▄", fg: "#b87333" }, // wooden/brass handle

  // Notepad & pencil (write)
  N: { char: "█", fg: "#fff3a0" }, // yellow notepad paper
  n: { char: "▀", fg: "#fff3a0", bg: "#d9c86a" }, // ruled notepad lines
  p: { char: "▄", fg: "#2266cc" }, // blue pencil

  // Hard hat & sparks (bash)
  K: { char: "█", fg: "#ffd400" }, // hard hat yellow
  k2: { char: "▄", fg: "#cc9900" }, // hat brim
  O: { char: "▀", fg: "#ff6600" }, // orange spark
  F: { char: "▄", fg: "#ffee44" }, // yellow spark

  // Mouth / speaking / emotion accents
  o: { char: "▄", fg: "#1a1d24", bg: "#f0f2f5" }, // small open mouth
  O2: { char: "█", fg: "#1a1d24" }, // wide open mouth
  X: { char: "!", fg: "#ff2222", bold: true }, // error shock mark
  v: { char: "▀", fg: "#22aa44" }, // confirm check glint
  w: { char: "▄", fg: "#ffd400" }, // hat brim single-char alias
  a: { char: "█", fg: "#cc2222" }, // wide speaking mouth inner
};

function eyeGlyphs(dir: EyeDirection, blink: boolean): [string, string] {
  if (blink) {
    return ["k", "k"];
  }
  switch (dir) {
    case "left":
      return ["Q", "Q"];
    case "right":
      return ["E", "E"];
    case "up":
      return ["U", "U"];
    case "down":
      return ["P", "P"];
    case "center":
      return ["P", "P"];
  }
}

function buildArt(options: ClippyFrameOptions): string[] {
  const { pose, tick, eyeDir, blink = false, amplitude = 0, halfStep = false } = options;
  const [le, re] = eyeGlyphs(eyeDir, blink && pose === "idle");

  switch (pose) {
    case "entrance": {
      const stage = tick % 3;
      if (stage === 0) {
        // Parachute / descending wire coil
        return [
          "  tTTTt  ",
          " T  t  T ",
          "   L S   ",
          "  L H R  ",
          "  S   M  ",
          "   b B   ",
          "         ",
        ];
      }
      if (stage === 1) {
        // Uncoiling mid-drop
        return [
          "   tTt   ",
          "  L H R  ",
          `  S${le}S${re}M  `,
          "  S H M  ",
          "  L S R  ",
          "   bBB   ",
          "         ",
        ];
      }
      // Landed bounce
      return [
        "         ",
        "   THT   ",
        "  e   e  ",
        `  S${le}S${re}M  `,
        "  H S M  ",
        "  L M R  ",
        "   bBB   ",
      ];
    }

    case "thinking": {
      const bulbOn = tick % 2 === 0;
      const bulbTop = bulbOn ? "yY" : "  ";
      const bulbBot = bulbOn ? "g " : "  ";
      return [
        `   THT ${bulbTop}`,
        `  e   e${bulbBot}`,
        `  S${le}S${re}M  `,
        "  H S d  ",
        "  L u M  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "search": {
      const sweep = tick % 2 === 0;
      if (sweep) {
        return [
          "   THT   ",
          "  e   e  ",
          `  S${le}S${re}M  `,
          "  H S cC ",
          "  L M CCh",
          "  S M R  ",
          "   bBB   ",
        ];
      }
      return [
        "   THT   ",
        "  e   e  ",
        `  S${le}S${re}M  `,
        " cC S M  ",
        "hCC M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "write": {
      const scribble = tick % 2 === 0;
      const penRow = scribble ? "  H pNN  " : "  H NpN  ";
      return [
        "   THT   ",
        "  e   e  ",
        `  S${le}S${re}M  `,
        penRow,
        "  L Mnn  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "bash": {
      const sparkA = tick % 2 === 0 ? "O" : "F";
      const sparkB = tick % 2 === 0 ? "F" : "O";
      return [
        `  tKKKt${sparkA} `,
        `  wwwww ${sparkB}`,
        `  S${le}S${re}M  `,
        "  H S M  ",
        "  L M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "listening": {
      // Lean forward with cupped wire hand; eyes widen as inputLevel rises
      const wide = amplitude > 0.35;
      const eL = wide ? "W" : le;
      const eR = wide ? "W" : re;
      const wave = amplitude > 0.2 ? (tick % 2 === 0 ? "c" : "y") : " ";
      return [
        `   THT  ${wave}`,
        "  e   e  ",
        `  S${eL}S${eR}M${wave} `,
        "  H S M  ",
        "  L M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "speaking": {
      // Real-time mouth/wire-bend amplitude frames driven by live.outputLevel
      const level = Math.min(3, Math.floor(Math.max(0, amplitude) * 4));
      if (level >= 3) {
        return [
          "  tTHTt  ",
          "  e   e  ",
          `  S${le}S${re}M  `,
          "  H a M  ",
          "  L M R  ",
          "  S M R  ",
          "   bBB   ",
        ];
      }
      if (level === 2) {
        return [
          "   THT   ",
          "  e   e  ",
          `  S${le}S${re}M  `,
          "  H o M  ",
          "  L M R  ",
          "  S M R  ",
          "   bBB   ",
        ];
      }
      if (level === 1) {
        return [
          "   THT   ",
          "  e   e  ",
          `  S${le}S${re}M  `,
          "  H d M  ",
          "  L M R  ",
          "  S M R  ",
          "   bBB   ",
        ];
      }
      return [
        "   THT   ",
        "  e   e  ",
        `  S${le}S${re}M  `,
        "  H S M  ",
        "  L M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "confirm": {
      const bounce = tick % 2 === 0;
      return [
        bounce ? "   THT v " : "   THT   ",
        "  e   T  ",
        `  S${le}S${re}M  `,
        " tH S M  ",
        "  L M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "error": {
      const shake = tick % 2 === 0;
      if (shake) {
        return [
          "X  THT  X",
          "  e   e  ",
          "  SWSWM  ",
          "  H o M  ",
          "  L M R  ",
          "  S M R  ",
          "   bBB   ",
        ];
      }
      return [
        " X THT X ",
        "  T   T  ",
        "  SWSWM  ",
        "  H a M  ",
        "  L M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }

    case "idle": {
      if (halfStep) {
        return [
          "   bHb   ",
          "  e   e  ",
          `  S${le}S${re}M  `,
          "  H S M  ",
          "  L M R  ",
          "  S M R  ",
          "   tTt   ",
        ];
      }
      const wiggle = tick % 8 === 7;
      return [
        wiggle ? "    THT  " : "   THT   ",
        "  e   e  ",
        `  S${le}S${re}M  `,
        "  H S M  ",
        "  L M R  ",
        "  S M R  ",
        "   bBB   ",
      ];
    }
  }
}

const spriteCache = new Map<string, Sprite>();

/**
 * Retrieve (or build and cache) the half-block pixel-art Clippy `Sprite` for the given animation state.
 */
export function getClippySprite(options: ClippyFrameOptions): Sprite {
  const ampBucket = Math.min(3, Math.floor(Math.max(0, options.amplitude ?? 0) * 4));
  const phaseTick =
    options.pose === "entrance"
      ? options.tick % 3
      : options.pose === "idle"
        ? options.tick % 8
        : options.tick % 2;
  const key = `${options.pose}:${phaseTick}:${options.eyeDir}:${options.blink ? 1 : 0}:${ampBucket}:${options.halfStep ? 1 : 0}`;
  const cached = spriteCache.get(key);
  if (cached) {
    return cached;
  }
  const sprite = createSprite(buildArt(options), BASE_PALETTE);
  spriteCache.set(key, sprite);
  return sprite;
}

/** Nominal dimensions of a Clippy sprite in terminal cells. */
export const CLIPPY_SPRITE_SIZE = {
  columns: 9,
  rows: 7,
} as const;
