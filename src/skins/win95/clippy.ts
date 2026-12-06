import {
  createSpring,
  drawSprite,
  type Frame,
  paint,
  type Rect,
  type Spring,
  setCell,
  text,
  truncate,
  wrap,
} from "tui";
import {
  CLIPPY_SPRITE_SIZE,
  type ClippyPose,
  type EyeDirection,
  getClippySprite,
} from "../../assets/clippy-sprites.ts";
import type { AppState } from "../../state/types.ts";
import { drawWin95Button } from "./chrome.ts";
import { clamp, pointInRect, WIN95 } from "./palette.ts";

/** Quick actions available in Clippy's interactive Office 97 speech bubble menu. */
export type ClippyMenuAction = "model" | "resume" | "live" | "compact" | "modern" | "hide";

const CLIPPY_MENU_OPTIONS: ReadonlyArray<{ id: ClippyMenuAction; label: string }> = [
  { id: "model", label: "Switch Model" },
  { id: "resume", label: "Resume Session" },
  { id: "live", label: "Toggle Live Voice" },
  { id: "compact", label: "Compact Context" },
  { id: "modern", label: "Switch to Modern" },
  { id: "hide", label: "Hide Clippy" },
];

/** Interactive hitboxes returned by Clippy each frame. */
export interface ClippyHits {
  spriteRect: Rect | null;
  bubbleRect: Rect | null;
  approveButton: Rect | null;
  denyButton: Rect | null;
  menuItems: Array<{ id: ClippyMenuAction; rect: Rect }>;
}

const ENTRANCE_DURATION_MS = 750;
const ERROR_LINGER_MS = 4000;

function classifyToolPose(toolName: string): ClippyPose {
  const lower = toolName.toLowerCase();
  if (
    lower.includes("read") ||
    lower.includes("grep") ||
    lower.includes("find") ||
    lower.includes("glob") ||
    lower.includes("search") ||
    lower.includes("ls")
  ) {
    return "search";
  }
  if (lower.includes("edit") || lower.includes("write") || lower.includes("patch")) {
    return "write";
  }
  if (
    lower.includes("bash") ||
    lower.includes("shell") ||
    lower.includes("exec") ||
    lower.includes("run")
  ) {
    return "bash";
  }
  return "thinking";
}

function resolveClippyPose(
  state: Readonly<AppState>,
  frameTime: number,
  activatedAt: number,
): ClippyPose {
  if (frameTime - activatedAt < ENTRANCE_DURATION_MS) {
    return "entrance";
  }
  if (state.dialog?.kind === "confirm") {
    return "confirm";
  }
  const recentError =
    state.phase === "error" ||
    (state.lastErrorAt !== undefined && Date.now() - state.lastErrorAt < ERROR_LINGER_MS);
  if (recentError) {
    return "error";
  }
  if (state.live.active) {
    if (state.live.phase === "speaking") {
      return "speaking";
    }
    if (state.live.phase === "listening" || state.live.phase === "connecting") {
      return "listening";
    }
    if (state.live.phase === "error") {
      return "error";
    }
  }
  const activeTool = state.activeTools[state.activeTools.length - 1];
  if (activeTool) {
    return classifyToolPose(activeTool.name);
  }
  if (state.compaction.active || state.phase === "thinking" || state.phase === "compacting") {
    return "thinking";
  }
  if (state.phase === "retrying") {
    return "error";
  }
  return "idle";
}

function resolveBubbleMessage(state: Readonly<AppState>, pose: ClippyPose): string {
  if (state.clippyMessage && state.clippyMessage.trim().length > 0) {
    return state.clippyMessage;
  }

  if (state.dialog?.kind === "confirm") {
    const detail = state.dialog.message || state.dialog.title;
    return `It looks like you are trying to ${detail.toLowerCase()}. Would you like help?`;
  }

  if (state.live.active && (pose === "speaking" || pose === "listening")) {
    const latest = state.live.transcripts[state.live.transcripts.length - 1];
    if (latest && latest.text.trim().length > 0) {
      const prefix = latest.role === "user" ? "You: " : "Pi: ";
      return `${prefix}${latest.text}`;
    }
    return pose === "speaking"
      ? "Speaking live! Check Voice.exe for levels."
      : "I'm all ears! Speak into your microphone.";
  }

  if (pose === "error") {
    if (state.retry.active) {
      return `Hold tight! Retry ${state.retry.attempt}/${state.retry.maxAttempts} in progress...`;
    }
    return state.lastError
      ? `Whoa! ${state.lastError}`
      : "Uh oh! Something tripped over a paperclip!";
  }

  if (state.compaction.active) {
    const pct = Math.round(state.compaction.progress * 100);
    return `Defragmenting memory blocks (${pct}%)! Don't unplug me!`;
  }

  const activeTool = state.activeTools[state.activeTools.length - 1];
  if (activeTool) {
    const target = activeTool.argsSummary ? ` ${activeTool.argsSummary}` : "";
    switch (pose) {
      case "search":
        return `Inspecting${target || " your files"} with my magnifying glass!`;
      case "write":
        return `Jotting down edits${target ? ` to${target}` : ""}!`;
      case "bash":
        return `Hard hat on! Running${target || " a shell command"}...`;
      default:
        return `Running ${activeTool.name}${target}...`;
    }
  }

  if (pose === "thinking") {
    return state.workingMessage || "Hmm... let me think about that!";
  }

  if (pose === "entrance") {
    return "Hi! I'm Clippy 95. Ready to write some code?";
  }

  if (state.phase === "streaming") {
    return "Typing at 60 FPS! Look at those tokens fly!";
  }

  return "It looks like you're writing code. Need a hand?";
}

function computeEyeDirection(
  pointer: { x: number; y: number },
  spriteX: number,
  spriteY: number,
): EyeDirection {
  if (pointer.x < 0 || pointer.y < 0) {
    return "center";
  }
  const eyeCenterX = spriteX + 4;
  const eyeCenterY = spriteY + 2;
  const dx = pointer.x - eyeCenterX;
  const dy = pointer.y - eyeCenterY;
  if (Math.abs(dx) <= 2 && Math.abs(dy) <= 1) {
    return "center";
  }
  if (Math.abs(dx) >= Math.abs(dy) * 1.5) {
    return dx < 0 ? "left" : "right";
  }
  return dy < 0 ? "up" : "down";
}

/**
 * Spring-positioned floating Clippy assistant with pale-yellow speech bubble,
 * eye-tracking, dragging, and clickable Win95 confirm buttons.
 */
export class Win95Clippy {
  private springX: Spring = createSpring(0, { stiffness: 180, damping: 20 });
  private springY: Spring = createSpring(0, { stiffness: 180, damping: 20 });
  private initialized = false;
  private activatedAt = 0;
  private userOffset: { x: number; y: number } | null = null;
  private dragging: {
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null = null;
  private menuOpen = false;
  private currentPose: ClippyPose = "entrance";
  private currentEyeDir: EyeDirection = "center";
  private currentMessage = "";
  private lastHits: ClippyHits = {
    spriteRect: null,
    bubbleRect: null,
    approveButton: null,
    denyButton: null,
    menuItems: [],
  };

  /** Reset entrance animation timer (called when Pi 95 skin activates). */
  resetEntrance(time = 0): void {
    this.activatedAt = time;
    this.initialized = false;
    this.menuOpen = false;
  }

  isMenuOpen(): boolean {
    return this.menuOpen;
  }

  toggleMenu(): boolean {
    this.menuOpen = !this.menuOpen;
    return this.menuOpen;
  }

  closeMenu(): void {
    this.menuOpen = false;
  }

  getPose(): ClippyPose {
    return this.currentPose;
  }

  getEyeDirection(): EyeDirection {
    return this.currentEyeDir;
  }

  getMessage(): string {
    return this.currentMessage;
  }

  getHits(): ClippyHits {
    return this.lastHits;
  }

  isDragging(): boolean {
    return this.dragging !== null;
  }

  startDrag(x: number, y: number): boolean {
    if (!pointInRect(x, y, this.lastHits.spriteRect)) {
      return false;
    }
    const sr = this.lastHits.spriteRect;
    if (!sr) {
      return false;
    }
    this.dragging = { offsetX: x - sr.x, offsetY: y - sr.y, startX: x, startY: y, moved: false };
    return true;
  }

  updateDrag(x: number, y: number, desktop: Rect): boolean {
    if (!this.dragging) {
      return false;
    }
    if (Math.abs(x - this.dragging.startX) > 1 || Math.abs(y - this.dragging.startY) > 1) {
      this.dragging.moved = true;
    }
    const nx = clamp(
      x - this.dragging.offsetX,
      desktop.x,
      desktop.x + desktop.columns - CLIPPY_SPRITE_SIZE.columns,
    );
    const ny = clamp(
      y - this.dragging.offsetY,
      desktop.y,
      desktop.y + desktop.rows - CLIPPY_SPRITE_SIZE.rows,
    );
    this.userOffset = { x: nx, y: ny };
    this.springX.set(nx);
    this.springY.set(ny);
    return true;
  }

  endDrag(): { dragged: boolean; wasClick: boolean } {
    if (!this.dragging) {
      return { dragged: false, wasClick: false };
    }
    const wasClick = !this.dragging.moved;
    this.dragging = null;
    return { dragged: true, wasClick };
  }

  render(frame: Frame, desktop: Rect, state: Readonly<AppState>): ClippyHits {
    if (!state.clippyVisible || desktop.columns < 18 || desktop.rows < 10) {
      this.lastHits = {
        spriteRect: null,
        bubbleRect: null,
        approveButton: null,
        denyButton: null,
        menuItems: [],
      };
      return this.lastHits;
    }

    const pose = resolveClippyPose(state, frame.time, this.activatedAt);
    this.currentPose = pose;

    // Target resting position on the desktop
    const defaultX = Math.max(
      desktop.x + 1,
      desktop.x + desktop.columns - CLIPPY_SPRITE_SIZE.columns - 2,
    );
    const defaultY = Math.max(
      desktop.y + 1,
      desktop.y + desktop.rows - CLIPPY_SPRITE_SIZE.rows - 1,
    );

    let targetX = this.userOffset ? this.userOffset.x : defaultX;
    let targetY = this.userOffset ? this.userOffset.y : defaultY;

    if (!this.userOffset && (pose === "confirm" || pose === "error")) {
      // Hop closer to center-right so user can't miss confirmations or errors
      targetX = Math.max(
        desktop.x + 2,
        Math.min(defaultX, Math.floor(desktop.x + desktop.columns * 0.68)),
      );
      targetY = Math.max(
        desktop.y + 4,
        Math.min(defaultY, Math.floor(desktop.y + desktop.rows * 0.55)),
      );
    }

    targetX = clamp(targetX, desktop.x, desktop.x + desktop.columns - CLIPPY_SPRITE_SIZE.columns);
    targetY = clamp(targetY, desktop.y, desktop.y + desktop.rows - CLIPPY_SPRITE_SIZE.rows);

    if (!this.initialized) {
      this.initialized = true;
      // Parachute drop from slightly above
      this.springX.set(targetX);
      this.springY.set(Math.max(desktop.y, targetY - 6));
    }

    this.springX.to(targetX);
    this.springY.to(targetY);

    const sx = Math.round(this.springX.update(frame));
    const sy = Math.round(this.springY.update(frame));

    // Eye tracking toward frame.pointer
    const eyeDir = computeEyeDirection(frame.pointer, sx, sy);
    this.currentEyeDir = eyeDir;

    // Animation tick & blink cadence
    const tick = Math.floor(frame.time / 150);
    const blink = pose === "idle" && tick % 26 === 0;
    const halfStep = pose === "idle" && Math.floor(frame.time / 420) % 2 === 1;
    const amplitude =
      pose === "speaking"
        ? state.live.outputLevel
        : pose === "listening"
          ? state.live.inputLevel
          : 0;

    const sprite = getClippySprite({
      pose,
      tick,
      eyeDir,
      blink,
      amplitude,
      halfStep,
    });
    drawSprite(frame, sprite, sx, sy, desktop);

    const spriteRect: Rect = {
      x: sx,
      y: sy,
      columns: CLIPPY_SPRITE_SIZE.columns,
      rows: CLIPPY_SPRITE_SIZE.rows,
    };

    // Pale-yellow (#ffffe1) speech bubble positioned above (or to the left of) Clippy
    const isConfirm = state.dialog?.kind === "confirm";
    const showMenu = this.menuOpen && !isConfirm;
    const message = showMenu ? "Need a hand? Pick an action:" : resolveBubbleMessage(state, pose);
    this.currentMessage = message;
    const bubbleW = clamp(
      isConfirm ? 38 : showMenu ? 30 : 32,
      18,
      Math.max(18, desktop.columns - 4),
    );
    const wrapped = wrap(message, bubbleW - 4).slice(0, isConfirm ? 3 : showMenu ? 1 : 2);
    const menuRows = showMenu ? CLIPPY_MENU_OPTIONS.length : 0;
    const bubbleH = wrapped.length + 2 + (isConfirm ? 2 : 0) + (showMenu ? menuRows + 1 : 0);

    const bx = clamp(
      sx + CLIPPY_SPRITE_SIZE.columns - bubbleW,
      desktop.x + 1,
      desktop.x + desktop.columns - bubbleW - 1,
    );
    const by = clamp(sy - bubbleH - 1, desktop.y, Math.max(desktop.y, sy - bubbleH));
    const bubbleRect: Rect = { x: bx, y: by, columns: bubbleW, rows: bubbleH };

    let approveButton: Rect | null = null;
    let denyButton: Rect | null = null;
    const menuItems: Array<{ id: ClippyMenuAction; rect: Rect }> = [];

    if (bubbleRect.rows >= 3 && bubbleRect.y + bubbleRect.rows <= desktop.y + desktop.rows) {
      paint(frame, bubbleRect, { fg: WIN95.bubbleText, bg: WIN95.bubbleBg });
      const borderStyle = frame.styles.style({
        fg: WIN95.bubbleBorder,
        bg: WIN95.bubbleBg,
      });

      const x0 = bubbleRect.x;
      const y0 = bubbleRect.y;
      const x1 = bubbleRect.x + bubbleRect.columns - 1;
      const y1 = bubbleRect.y + bubbleRect.rows - 1;

      setCell(frame.cells, x0, y0, 0x250c, borderStyle);
      setCell(frame.cells, x1, y0, 0x2510, borderStyle);
      setCell(frame.cells, x0, y1, 0x2514, borderStyle);
      setCell(frame.cells, x1, y1, 0x2518, borderStyle);
      for (let x = x0 + 1; x < x1; x++) {
        setCell(frame.cells, x, y0, 0x2500, borderStyle);
        setCell(frame.cells, x, y1, 0x2500, borderStyle);
      }
      for (let y = y0 + 1; y < y1; y++) {
        setCell(frame.cells, x0, y, 0x2502, borderStyle);
        setCell(frame.cells, x1, y, 0x2502, borderStyle);
      }

      // Speech bubble tail pointing down toward Clippy's head
      const tailX = clamp(sx + 4, x0 + 2, x1 - 2);
      setCell(frame.cells, tailX, y1, 0x252c, borderStyle); // ┬
      if (y1 + 1 < desktop.y + desktop.rows && y1 + 1 < sy) {
        text(frame, tailX, y1 + 1, "▼", { fg: WIN95.bubbleBg, bg: WIN95.desktopTeal });
      }

      // Render bubble text lines
      for (let i = 0; i < wrapped.length; i++) {
        const line = truncate(wrapped[i] ?? "", bubbleW - 4);
        text(frame, x0 + 2, y0 + 1 + i, line, {
          fg: WIN95.bubbleText,
          bg: WIN95.bubbleBg,
          bold: showMenu,
        });
      }

      // Interactive Office 97 quick-action menu when Clippy is clicked
      if (showMenu) {
        const startY = y0 + 1 + wrapped.length + 1;
        for (let i = 0; i < CLIPPY_MENU_OPTIONS.length; i++) {
          const opt = CLIPPY_MENU_OPTIONS[i];
          const rowY = startY + i;
          if (!opt || rowY >= y1) {
            break;
          }
          const rowRect: Rect = { x: x0 + 2, y: rowY, columns: bubbleW - 4, rows: 1 };
          const hovered = pointInRect(frame.pointer.x, frame.pointer.y, rowRect);
          if (hovered) {
            paint(frame, rowRect, { fg: WIN95.selectionFg, bg: WIN95.selectionBg });
          }
          text(
            frame,
            rowRect.x,
            rowY,
            truncate(`• ${opt.label}`, rowRect.columns),
            {
              fg: hovered ? WIN95.selectionFg : WIN95.userHeading,
              bg: hovered ? WIN95.selectionBg : WIN95.bubbleBg,
              bold: hovered,
            },
            rowRect,
          );
          menuItems.push({ id: opt.id, rect: rowRect });
        }
      }

      // Clickable 3D beveled [ Approve ] and [ Deny ] buttons during confirmation dialogs
      if (isConfirm && state.dialog?.kind === "confirm") {
        const btnY = y1 - 1;
        approveButton = { x: x0 + 2, y: btnY, columns: 11, rows: 1 };
        denyButton = { x: x0 + 15, y: btnY, columns: 8, rows: 1 };
        drawWin95Button(frame, approveButton, "Approve", {
          focused: state.dialog.selectedButton === "confirm",
        });
        drawWin95Button(frame, denyButton, "Deny", {
          focused: state.dialog.selectedButton === "cancel",
          danger: true,
        });
      }
    }

    // Request animation frames while Clippy is active in motion/live/tool/entrance poses
    if (
      pose !== "idle" ||
      this.springX.moving ||
      this.springY.moving ||
      frame.time - this.activatedAt < ENTRANCE_DURATION_MS
    ) {
      frame.animate();
    }

    this.lastHits = { spriteRect, bubbleRect, approveButton, denyButton, menuItems };
    return this.lastHits;
  }
}
