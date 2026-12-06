import {
  type Canvas,
  type Color,
  createCanvas,
  createSprite,
  drawCanvas,
  drawShader,
  drawSprite,
  type Frame,
  fill,
  paint,
  type Rect,
  rgb,
  type Sprite,
  setCell,
  text,
  truncate,
} from "tui";
import type { AppState } from "../../state/types.ts";
import { WIN95, WIN95_GRADIENT } from "./palette.ts";

/** Identifier for a desktop shortcut icon. */
export type DesktopIconId = "repo" | "sessions" | "voice" | "taskmgr" | "recycle";

/** Metadata for a desktop icon rendered along the left edge. */
export interface DesktopIconDef {
  id: DesktopIconId;
  label: string;
  sprite: Sprite;
}

/** Hitbox returned when rendering a desktop icon. */
export interface DesktopIconHit {
  id: DesktopIconId;
  rect: Rect;
}

/** Hitboxes returned when rendering a window titlebar. */
export interface TitlebarHits {
  bar: Rect;
  minimize: Rect | null;
  maximize: Rect | null;
  close: Rect | null;
}

/** Entry in the cascading Pi 95 Start Menu. */
export interface StartMenuItem {
  id: string;
  label: string;
  icon: string;
  shortcut?: string;
  separatorBefore?: boolean;
}

/** Hitboxes returned when rendering the Taskbar. */
export interface TaskbarHits {
  startButton: Rect;
  windowButtons: Array<{ id: string; rect: Rect }>;
  trayMic: Rect | null;
}

/** Hitboxes returned when rendering the Start Menu. */
export interface StartMenuHits {
  menuRect: Rect;
  items: Array<{ id: string; index: number; rect: Rect }>;
}

/** Window summary needed by the Taskbar. */
export interface TaskbarWindowEntry {
  id: string;
  title: string;
  icon: string;
  minimized: boolean;
  active: boolean;
}

// Micro pixel-art sprites for desktop icons (4x2 cells each)
const ICON_SPRITES: Record<DesktopIconId, Sprite> = {
  repo: createSprite(["yYY ", "YYYY"], {
    y: { char: "▄", fg: "#e6b800", bg: WIN95.desktopTeal },
    Y: { char: "█", fg: "#ffd43b" },
  }),
  sessions: createSprite(["WWWW", "WbbW"], {
    W: { char: "█", fg: "#ffffff" },
    b: { char: "▀", fg: "#000080", bg: "#ffffff" },
  }),
  voice: createSprite(["gggg", "gGGg"], {
    g: { char: "█", fg: "#202020" },
    G: { char: "▀", fg: "#00ff41", bg: "#081008" },
  }),
  taskmgr: createSprite(["kkkk", "kggk"], {
    k: { char: "█", fg: "#101810" },
    g: { char: "▄", fg: "#00ff41", bg: "#0f380f" },
  }),
  recycle: createSprite(["cCCc", "cSSc"], {
    c: { char: "█", fg: "#b8c0cc" },
    C: { char: "▀", fg: "#ffffff", bg: "#808080" },
    S: { char: "▄", fg: "#00aa44", bg: "#c0c0c0" },
  }),
};

/** Built-in left-edge desktop shortcut definitions. */
export const DESKTOP_ICONS: readonly DesktopIconDef[] = [
  { id: "repo", label: "My Repo", sprite: ICON_SPRITES.repo },
  { id: "sessions", label: "Sessions", sprite: ICON_SPRITES.sessions },
  { id: "voice", label: "Voice.exe", sprite: ICON_SPRITES.voice },
  { id: "taskmgr", label: "TaskMgr", sprite: ICON_SPRITES.taskmgr },
  { id: "recycle", label: "Recycle", sprite: ICON_SPRITES.recycle },
];

/** Default Start Menu entries wired to Pi commands and Win95 apps. */
export const START_MENU_ITEMS: readonly StartMenuItem[] = [
  { id: "model", label: "Select Model...", icon: "◆", shortcut: "/model" },
  { id: "resume", label: "Resume Session...", icon: "▤", shortcut: "/resume" },
  { id: "tree", label: "Session Tree", icon: "⑂", shortcut: "/tree" },
  { id: "compact", label: "Disk Defrag (/compact)", icon: "▥", shortcut: "/compact" },
  { id: "live", label: "Pi Live Voice", icon: "●", shortcut: "/live", separatorBefore: true },
  { id: "voice", label: "Voice.exe", icon: "♫" },
  { id: "taskmgr", label: "TaskMgr.exe", icon: "▦" },
  { id: "clippy", label: "Toggle Clippy", icon: "📎", separatorBefore: true },
  { id: "screensaver", label: "Starfield Screensaver", icon: "✦" },
  { id: "skin-modern", label: "Switch to Modern Skin", icon: "◈", separatorBefore: true },
  { id: "quit", label: "Shut Down...", icon: "⏻", separatorBefore: true },
];

interface Star {
  x: number;
  y: number;
  z: number;
}

/** Subtle idle 3D braille Starfield screensaver for the teal desktop. */
export class DesktopStarfield {
  private stars: Star[] = [];
  private canvas: Canvas = createCanvas("braille");
  private lastW = 0;
  private lastH = 0;

  constructor(count = 48) {
    // Deterministic pseudo-random seed so tests are stable and jitter-free.
    let seed = 0x51a4f1e1;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    for (let i = 0; i < count; i++) {
      this.stars.push({
        x: (rand() - 0.5) * 2,
        y: (rand() - 0.5) * 2,
        z: 0.1 + rand() * 0.9,
      });
    }
  }

  render(frame: Frame, rect: Rect): void {
    if (rect.columns <= 0 || rect.rows <= 0) {
      return;
    }
    if (this.lastW !== rect.columns || this.lastH !== rect.rows) {
      this.canvas.resize(rect.columns, rect.rows);
      this.lastW = rect.columns;
      this.lastH = rect.rows;
    } else {
      this.canvas.clear();
    }

    const dt = Math.min(0.1, Math.max(0.016, (frame.delta || 16) / 1000));
    const cx = this.canvas.width / 2;
    const cy = this.canvas.height / 2;

    for (const star of this.stars) {
      star.z -= dt * 0.35;
      if (star.z <= 0.05) {
        star.z = 1;
      }
      const px = Math.floor(cx + (star.x / star.z) * cx * 0.65);
      const py = Math.floor(cy + (star.y / star.z) * cy * 0.65);
      if (px >= 0 && px < this.canvas.width && py >= 0 && py < this.canvas.height) {
        const brightness = star.z < 0.35 ? 0xffffff : star.z < 0.7 ? 0xa8e0e0 : 0x4ca8a8;
        this.canvas.set(px, py, brightness);
      }
    }

    drawCanvas(frame, rect, this.canvas);
    frame.animate();
  }
}

/** Paint the classic `#008080` Win95 teal desktop background, optionally with starfield. */
export function drawDesktopBackground(
  frame: Frame,
  rect: Rect,
  starfield: DesktopStarfield | null,
  showStarfield: boolean,
): void {
  paint(frame, rect, { fg: WIN95.light, bg: WIN95.desktopTeal });
  if (showStarfield && starfield) {
    starfield.render(frame, rect);
  }
}

/** Draw clickable left-column Win95 desktop icons and return their hit rectangles. */
export function drawDesktopIcons(
  frame: Frame,
  desktopRect: Rect,
  selectedId: DesktopIconId | null,
  cwdLabel?: string,
): DesktopIconHit[] {
  const hits: DesktopIconHit[] = [];
  const colWidth = 10;
  const rowStride = 4;
  let col = desktopRect.x + 1;
  let row = desktopRect.y + 1;

  for (const icon of DESKTOP_ICONS) {
    if (row + 3 > desktopRect.y + desktopRect.rows) {
      col += colWidth + 1;
      row = desktopRect.y + 1;
    }
    if (col + colWidth > desktopRect.x + desktopRect.columns) {
      break;
    }

    const hitRect: Rect = { x: col, y: row, columns: colWidth, rows: 3 };
    const spriteX = col + Math.floor((colWidth - icon.sprite.columns) / 2);
    drawSprite(frame, icon.sprite, spriteX, row, desktopRect);

    const selected = selectedId === icon.id;
    const rawLabel = icon.id === "repo" && cwdLabel ? cwdLabel : icon.label;
    const label = truncate(rawLabel, colWidth);
    const labelX = col + Math.floor((colWidth - label.length) / 2);
    if (selected) {
      paint(
        frame,
        { x: col, y: row + 2, columns: colWidth, rows: 1 },
        { fg: WIN95.selectionFg, bg: WIN95.selectionBg },
      );
      text(frame, labelX, row + 2, label, {
        fg: WIN95.selectionFg,
        bg: WIN95.selectionBg,
        bold: true,
      });
    } else {
      text(frame, labelX, row + 2, label, {
        fg: WIN95.light,
        bg: WIN95.desktopTeal,
      });
    }

    hits.push({ id: icon.id, rect: hitRect });
    row += rowStride;
  }

  return hits;
}

/** Draw a soft tinted drop shadow 1–2 columns right and 1 row below a floating window. */
export function drawDropShadow(frame: Frame, rect: Rect, bounds: Rect): void {
  const shadowStyle = frame.styles.style({ fg: WIN95.desktopShadow, bg: WIN95.desktopShadow });
  const rightX = rect.x + rect.columns;
  const bottomY = rect.y + rect.rows;

  // Right vertical shadow strip (2 cells wide)
  const rightCols = Math.min(2, bounds.x + bounds.columns - rightX);
  if (rightCols > 0 && rightX >= bounds.x) {
    const topY = Math.max(bounds.y, rect.y + 1);
    const h = Math.min(bounds.y + bounds.rows, bottomY + 1) - topY;
    if (h > 0) {
      fill(frame.cells, { x: rightX, y: topY, columns: rightCols, rows: h }, shadowStyle);
    }
  }

  // Bottom horizontal shadow strip (1 cell tall)
  if (bottomY >= bounds.y && bottomY < bounds.y + bounds.rows) {
    const leftX = Math.max(bounds.x, rect.x + 2);
    const w = Math.min(bounds.x + bounds.columns, rightX) - leftX;
    if (w > 0) {
      fill(frame.cells, { x: leftX, y: bottomY, columns: w, rows: 1 }, shadowStyle);
    }
  }
}

export interface BevelBoxOptions {
  /** Sunken inset look (e.g. text input or status tray) instead of raised panel. */
  sunken?: boolean;
  /** Fill interior color (defaults to WIN95.face). */
  fillBg?: Color;
  /** Text foreground on fill (defaults to WIN95.text). */
  fillFg?: Color;
}

/** Draw a classic 3D pixel-beveled Win95 panel. */
export function drawBevelBox(frame: Frame, rect: Rect, options: BevelBoxOptions = {}): void {
  if (rect.columns < 2 || rect.rows < 2) {
    return;
  }
  const sunken = options.sunken ?? false;
  const fillBg = options.fillBg ?? WIN95.face;
  const fillFg = options.fillFg ?? WIN95.text;

  paint(frame, rect, { fg: fillFg, bg: fillBg });

  const topLeftColor = sunken ? WIN95.shadow : WIN95.light;
  const bottomRightColor = sunken ? WIN95.light : WIN95.darkShadow;
  const topStyle = frame.styles.style({ fg: topLeftColor, bg: fillBg });
  const botStyle = frame.styles.style({ fg: bottomRightColor, bg: fillBg });

  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.columns - 1;
  const y1 = rect.y + rect.rows - 1;

  // Corners
  setCell(frame.cells, x0, y0, 0x250c, topStyle); // ┌
  setCell(frame.cells, x1, y0, 0x2510, botStyle); // ┐
  setCell(frame.cells, x0, y1, 0x2514, topStyle); // └
  setCell(frame.cells, x1, y1, 0x2518, botStyle); // ┘

  // Top & bottom horizontal edges
  for (let x = x0 + 1; x < x1; x++) {
    setCell(frame.cells, x, y0, 0x2500, topStyle); // ─
    setCell(frame.cells, x, y1, 0x2500, botStyle); // ─
  }

  // Left & right vertical edges
  for (let y = y0 + 1; y < y1; y++) {
    setCell(frame.cells, x0, y, 0x2502, topStyle); // │
    setCell(frame.cells, x1, y, 0x2502, botStyle); // │
  }
}

export interface Win95ButtonOptions {
  pressed?: boolean;
  focused?: boolean;
  danger?: boolean;
}

/** Draw a tactile raised/pressed 3D Win95 button (`[ Label ]`) inside a 1-row or multi-row rect. */
export function drawWin95Button(
  frame: Frame,
  rect: Rect,
  label: string,
  options: Win95ButtonOptions = {},
): void {
  if (rect.columns <= 0 || rect.rows <= 0) {
    return;
  }
  const pressed = options.pressed ?? false;
  const bg = pressed ? WIN95.faceDark : WIN95.face;
  const fg = options.danger ? WIN95.errorRed : WIN95.text;

  if (rect.rows >= 3) {
    drawBevelBox(frame, rect, { sunken: pressed, fillBg: bg, fillFg: fg });
    const innerW = Math.max(0, rect.columns - 2);
    const clipped = truncate(label, innerW);
    const tx = rect.x + 1 + Math.floor((innerW - clipped.length) / 2);
    const ty = rect.y + Math.floor(rect.rows / 2);
    text(frame, tx, ty, clipped, { fg, bg, bold: options.focused });
    return;
  }

  // Compact 1-row button with left/right highlight/shadow brackets
  paint(frame, rect, { fg, bg });
  const leftBracketStyle = frame.styles.style({
    fg: pressed ? WIN95.darkShadow : WIN95.light,
    bg,
    bold: true,
  });
  const rightBracketStyle = frame.styles.style({
    fg: pressed ? WIN95.light : WIN95.darkShadow,
    bg,
    bold: true,
  });
  if (rect.columns >= 3) {
    setCell(frame.cells, rect.x, rect.y, 0x5b, leftBracketStyle); // [
    setCell(frame.cells, rect.x + rect.columns - 1, rect.y, 0x5d, rightBracketStyle); // ]
    const innerW = rect.columns - 2;
    const clipped = truncate(label, innerW);
    const tx = rect.x + 1 + Math.floor((innerW - clipped.length) / 2);
    text(frame, tx, rect.y, clipped, { fg, bg, bold: options.focused });
  } else {
    text(frame, rect.x, rect.y, truncate(label, rect.columns), { fg, bg });
  }
}

export interface TitlebarOptions {
  active: boolean;
  icon?: string;
  minimizable?: boolean;
  maximizable?: boolean;
  maximized?: boolean;
  closable?: boolean;
}

/**
 * Draw a Bayer-dithered Win98 horizontal gradient titlebar with clickable `[_]` `[□]` `[×]` buttons.
 */
export function drawTitlebar(
  frame: Frame,
  rect: Rect,
  title: string,
  options: TitlebarOptions,
): TitlebarHits {
  const hits: TitlebarHits = {
    bar: rect,
    minimize: null,
    maximize: null,
    close: null,
  };
  if (rect.columns <= 0 || rect.rows <= 0) {
    return hits;
  }

  const [r0, g0, b0] = options.active ? WIN95_GRADIENT.activeStart : WIN95_GRADIENT.inactiveStart;
  const [r1, g1, b1] = options.active ? WIN95_GRADIENT.activeEnd : WIN95_GRADIENT.inactiveEnd;
  const span = Math.max(1, rect.columns - 1);

  drawShader(frame, rect, (x) => {
    const t = x / span;
    return rgb(r0 + (r1 - r0) * t, g0 + (g1 - g0) * t, b0 + (b1 - b0) * t);
  });

  // Compute titlebar control buttons from right to left
  let rightCursor = rect.x + rect.columns;
  const btnWidth = 3;

  if (options.closable !== false && rightCursor - btnWidth > rect.x + 4) {
    rightCursor -= btnWidth;
    hits.close = { x: rightCursor, y: rect.y, columns: btnWidth, rows: 1 };
    drawWin95Button(frame, hits.close, "×");
  }
  if (options.maximizable !== false && rightCursor - btnWidth > rect.x + 4) {
    rightCursor -= btnWidth;
    hits.maximize = { x: rightCursor, y: rect.y, columns: btnWidth, rows: 1 };
    drawWin95Button(frame, hits.maximize, options.maximized ? "❐" : "□");
  }
  if (options.minimizable !== false && rightCursor - btnWidth > rect.x + 4) {
    rightCursor -= btnWidth;
    hits.minimize = { x: rightCursor, y: rect.y, columns: btnWidth, rows: 1 };
    drawWin95Button(frame, hits.minimize, "_");
  }

  const prefix = options.icon ? `${options.icon} ` : "";
  const maxTitleWidth = Math.max(0, rightCursor - (rect.x + 1) - 1);
  const label = truncate(`${prefix}${title}`, maxTitleWidth);
  const titleBg = options.active ? WIN95.titleActiveStart : WIN95.titleInactiveStart;
  const titleFg = options.active ? WIN95.textInverse : WIN95.lightInner;
  if (label.length > 0) {
    text(frame, rect.x + 1, rect.y, label, { fg: titleFg, bg: titleBg, bold: true });
  }

  return hits;
}

/** Draw a classic Win95 XOR-style wireframe rectangle for minimize/restore zoom transitions. */
export function drawWireframeRect(frame: Frame, rect: Rect): void {
  const x0 = Math.round(rect.x);
  const y0 = Math.round(rect.y);
  const w = Math.max(2, Math.round(rect.columns));
  const h = Math.max(2, Math.round(rect.rows));
  const x1 = x0 + w - 1;
  const y1 = y0 + h - 1;

  const wireStyle = frame.styles.style({ fg: WIN95.light, bg: WIN95.desktopShadow, bold: true });

  setCell(frame.cells, x0, y0, 0x250c, wireStyle);
  setCell(frame.cells, x1, y0, 0x2510, wireStyle);
  setCell(frame.cells, x0, y1, 0x2514, wireStyle);
  setCell(frame.cells, x1, y1, 0x2518, wireStyle);

  for (let x = x0 + 1; x < x1; x++) {
    const ch = x % 2 === 0 ? 0x2500 : 0x2504; // ─ / ┄
    setCell(frame.cells, x, y0, ch, wireStyle);
    setCell(frame.cells, x, y1, ch, wireStyle);
  }
  for (let y = y0 + 1; y < y1; y++) {
    setCell(frame.cells, x0, y, 0x2506, wireStyle); // ┆
    setCell(frame.cells, x1, y, 0x2506, wireStyle);
  }
}

function formatClock(now = new Date()): string {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Draw the pinned bottom Win95 Taskbar (`[⊞ Start]`, open window buttons, sunken System Tray).
 */
export function drawTaskbar(
  frame: Frame,
  rect: Rect,
  windows: readonly TaskbarWindowEntry[],
  startMenuOpen: boolean,
  state: Readonly<AppState>,
  clockOverride?: string,
): TaskbarHits {
  paint(frame, rect, { fg: WIN95.text, bg: WIN95.face });

  // Top highlight divider row if taskbar is 2 rows tall; otherwise render everything on row 0
  const barY = rect.rows >= 2 ? rect.y + 1 : rect.y;
  if (rect.rows >= 2) {
    const hlStyle = frame.styles.style({ fg: WIN95.light, bg: WIN95.face });
    for (let x = rect.x; x < rect.x + rect.columns; x++) {
      setCell(frame.cells, x, rect.y, 0x2580, hlStyle); // ▀ thin white bevel line
    }
  }

  // [⊞ Start] button
  const startWidth = 10;
  const startButton: Rect = { x: rect.x + 1, y: barY, columns: startWidth, rows: 1 };
  drawWin95Button(frame, startButton, "⊞ Start", {
    pressed: startMenuOpen,
    focused: startMenuOpen,
  });

  // System Tray on the right
  const clockStr = clockOverride ?? formatClock();
  const ctxPct = `${Math.round(state.metrics.contextPercent)}%`;
  const toolBadge = state.activeTools.length > 0 ? ` ⚙${state.activeTools.length}` : "";
  const liveMicActive = state.live.active;
  const micPulse = Math.floor(frame.time / 450) % 2 === 0;
  const micChar = liveMicActive ? (state.live.muted ? "○" : "●") : "·";
  const trayInner = ` ${micChar}${toolBadge} ${ctxPct} ${clockStr} `;
  const trayWidth = Math.min(rect.columns - startWidth - 4, trayInner.length + 2);
  const trayX = rect.x + rect.columns - trayWidth - 1;
  let trayMic: Rect | null = null;

  if (trayWidth >= 8) {
    paint(
      frame,
      { x: trayX, y: barY, columns: trayWidth, rows: 1 },
      { fg: WIN95.text, bg: WIN95.faceDark },
    );
    setCell(
      frame.cells,
      trayX,
      barY,
      0x2502,
      frame.styles.style({ fg: WIN95.shadow, bg: WIN95.faceDark }),
    );
    setCell(
      frame.cells,
      trayX + trayWidth - 1,
      barY,
      0x2502,
      frame.styles.style({ fg: WIN95.light, bg: WIN95.faceDark }),
    );

    const micX = trayX + 2;
    const micColor = !liveMicActive
      ? WIN95.shadow
      : state.live.muted
        ? WIN95.warningAmber
        : state.live.phase === "speaking"
          ? WIN95.crtGreen
          : micPulse
            ? WIN95.crtRed
            : WIN95.errorRed;
    text(frame, micX, barY, micChar, { fg: micColor, bg: WIN95.faceDark, bold: liveMicActive });
    trayMic = { x: micX, y: barY, columns: 2, rows: 1 };

    const rest = truncate(`${toolBadge} ${ctxPct} ${clockStr}`, Math.max(0, trayWidth - 4));
    text(frame, micX + 1, barY, rest, { fg: WIN95.text, bg: WIN95.faceDark });
  }

  // Open window task buttons in the middle
  const windowButtons: Array<{ id: string; rect: Rect }> = [];
  const btnAreaLeft = startButton.x + startButton.columns + 1;
  const btnAreaRight = Math.max(btnAreaLeft, trayX - 1);
  const availWidth = btnAreaRight - btnAreaLeft;

  if (windows.length > 0 && availWidth >= 8) {
    const perBtn = Math.min(18, Math.max(8, Math.floor(availWidth / windows.length) - 1));
    let cx = btnAreaLeft;
    for (const win of windows) {
      if (cx + perBtn > btnAreaRight) {
        break;
      }
      const btnRect: Rect = { x: cx, y: barY, columns: perBtn, rows: 1 };
      const label = truncate(`${win.icon} ${win.title}`, perBtn - 2);
      drawWin95Button(frame, btnRect, label, {
        pressed: win.active && !win.minimized,
        focused: win.active && !win.minimized,
      });
      windowButtons.push({ id: win.id, rect: btnRect });
      cx += perBtn + 1;
    }
  }

  return { startButton, windowButtons, trayMic };
}

/**
 * Draw the cascading Win95 Start Menu anchored directly above `[⊞ Start]`,
 * complete with vertical `#000080` `"Pi 95"` sidebar.
 */
export function drawStartMenu(
  frame: Frame,
  taskbarY: number,
  items: readonly StartMenuItem[],
  selectedIndex: number,
): StartMenuHits {
  const menuWidth = Math.min(34, Math.max(24, frame.rect.columns - 4));
  // Count rows: items + separators + top/bottom border
  let innerRows = 0;
  for (const item of items) {
    if (item.separatorBefore) {
      innerRows += 1;
    }
    innerRows += 1;
  }
  const menuHeight = Math.min(Math.max(6, taskbarY), innerRows + 2);
  const menuRect: Rect = {
    x: 1,
    y: Math.max(0, taskbarY - menuHeight),
    columns: menuWidth,
    rows: menuHeight,
  };

  drawDropShadow(frame, menuRect, frame.rect);
  drawBevelBox(frame, menuRect, { sunken: false, fillBg: WIN95.face, fillFg: WIN95.text });

  // Vertical blue "Pi 95" sidebar (3 columns inside left border)
  const sidebarRect: Rect = {
    x: menuRect.x + 1,
    y: menuRect.y + 1,
    columns: 3,
    rows: Math.max(0, menuRect.rows - 2),
  };
  paint(frame, sidebarRect, { fg: WIN95.textInverse, bg: WIN95.titleActiveStart });
  const verticalBrand = ["9", "5", " ", "i", "P"];
  for (let i = 0; i < verticalBrand.length; i++) {
    const ry = sidebarRect.y + sidebarRect.rows - 1 - i;
    if (ry >= sidebarRect.y) {
      text(frame, sidebarRect.x + 1, ry, verticalBrand[i] ?? "", {
        fg: WIN95.textInverse,
        bg: WIN95.titleActiveStart,
        bold: true,
      });
    }
  }

  // Menu items
  const itemLeft = sidebarRect.x + sidebarRect.columns;
  const itemWidth = Math.max(1, menuRect.x + menuRect.columns - 1 - itemLeft);
  const maxY = menuRect.y + menuRect.rows - 1;
  let cursorY = menuRect.y + 1;
  const hits: Array<{ id: string; index: number; rect: Rect }> = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    if (!item || cursorY >= maxY) {
      break;
    }
    if (item.separatorBefore && cursorY < maxY - 1) {
      const sepStyle = frame.styles.style({ fg: WIN95.shadow, bg: WIN95.face });
      for (let x = itemLeft; x < itemLeft + itemWidth; x++) {
        setCell(frame.cells, x, cursorY, 0x2500, sepStyle);
      }
      cursorY += 1;
    }
    if (cursorY >= maxY) {
      break;
    }

    const rowRect: Rect = { x: itemLeft, y: cursorY, columns: itemWidth, rows: 1 };
    const selected = idx === selectedIndex;
    const bg = selected ? WIN95.selectionBg : WIN95.face;
    const fg = selected ? WIN95.selectionFg : WIN95.text;
    paint(frame, rowRect, { fg, bg });

    const label = truncate(` ${item.icon} ${item.label}`, itemWidth - 1);
    text(frame, itemLeft, cursorY, label, { fg, bg, bold: selected });

    hits.push({ id: item.id, index: idx, rect: rowRect });
    cursorY += 1;
  }

  return { menuRect, items: hits };
}
