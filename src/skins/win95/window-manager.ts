import { createTransition, easeOut, type Frame, type Rect, type Transition } from "tui";
import { drawWireframeRect, type TitlebarHits } from "./chrome.ts";
import { clamp, pointInRect } from "./palette.ts";

/** Built-in Win95 application window IDs. */
export type Win95WindowId = "pi" | "voice" | "taskmgr" | "explorer";

/** State of a single managed Win95 window. */
export interface ManagedWindow {
  id: Win95WindowId;
  title: string;
  icon: string;
  rect: Rect;
  restoreRect: Rect;
  minWidth: number;
  minHeight: number;
  open: boolean;
  minimized: boolean;
  maximized: boolean;
  closable: boolean;
  zIndex: number;
}

interface ZoomAnimation {
  id: Win95WindowId;
  from: Rect;
  to: Rect;
  transition: Transition;
}

interface DragState {
  id: Win95WindowId;
  offsetX: number;
  offsetY: number;
}

/** Hit test outcome for a mouse click on the window stack. */
export type WindowHit =
  | { kind: "none" }
  | { kind: "minimize"; id: Win95WindowId }
  | { kind: "maximize"; id: Win95WindowId }
  | { kind: "close"; id: Win95WindowId }
  | { kind: "titlebar"; id: Win95WindowId }
  | { kind: "body"; id: Win95WindowId };

function lerpRect(a: Rect, b: Rect, t: number): Rect {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    columns: a.columns + (b.columns - a.columns) * t,
    rows: a.rows + (b.rows - a.rows) * t,
  };
}

/**
 * Draggable, z-ordered Win95 multi-window manager with classic wireframe minimize/restore zoom animations.
 */
export class Win95WindowManager {
  private windows = new Map<Win95WindowId, ManagedWindow>();
  private zCounter = 10;
  private drag: DragState | null = null;
  private zooms: ZoomAnimation[] = [];
  private titlebarHits = new Map<Win95WindowId, TitlebarHits>();
  private taskbarButtonRects = new Map<string, Rect>();
  private initializedBounds = false;

  constructor() {
    this.windows.set("pi", {
      id: "pi",
      title: "PI.EXE - Coding Agent",
      icon: "π",
      rect: { x: 12, y: 1, columns: 66, rows: 20 },
      restoreRect: { x: 12, y: 1, columns: 66, rows: 20 },
      minWidth: 36,
      minHeight: 12,
      open: true,
      minimized: false,
      maximized: false,
      closable: false,
      zIndex: 10,
    });

    this.windows.set("voice", {
      id: "voice",
      title: "Voice.exe - Pi Live",
      icon: "♫",
      rect: { x: 16, y: 3, columns: 44, rows: 15 },
      restoreRect: { x: 16, y: 3, columns: 44, rows: 15 },
      minWidth: 32,
      minHeight: 12,
      open: false,
      minimized: false,
      maximized: false,
      closable: true,
      zIndex: 11,
    });

    this.windows.set("taskmgr", {
      id: "taskmgr",
      title: "TaskMgr.exe - Performance",
      icon: "▦",
      rect: { x: 22, y: 4, columns: 46, rows: 16 },
      restoreRect: { x: 22, y: 4, columns: 46, rows: 16 },
      minWidth: 32,
      minHeight: 12,
      open: false,
      minimized: false,
      maximized: false,
      closable: true,
      zIndex: 12,
    });

    this.windows.set("explorer", {
      id: "explorer",
      title: "Explorer.exe",
      icon: "▤",
      rect: { x: 14, y: 2, columns: 52, rows: 18 },
      restoreRect: { x: 14, y: 2, columns: 52, rows: 18 },
      minWidth: 34,
      minHeight: 12,
      open: false,
      minimized: false,
      maximized: false,
      closable: true,
      zIndex: 13,
    });
  }

  /** Ensure default window positions fit the current desktop bounds nicely. */
  syncDesktopBounds(desktop: Rect): void {
    if (desktop.columns <= 0 || desktop.rows <= 0) {
      return;
    }

    if (!this.initializedBounds) {
      this.initializedBounds = true;
      const pi = this.windows.get("pi");
      if (pi) {
        const leftGutter = desktop.columns >= 90 ? 12 : 2;
        const rightGutter = desktop.columns >= 100 ? 14 : 2;
        const w = clamp(
          desktop.columns - leftGutter - rightGutter,
          Math.min(pi.minWidth, desktop.columns),
          desktop.columns,
        );
        const h = clamp(desktop.rows - 2, Math.min(pi.minHeight, desktop.rows), desktop.rows);
        pi.rect = {
          x: desktop.x + Math.min(leftGutter, Math.max(0, desktop.columns - w)),
          y: desktop.y + (desktop.rows > h ? 1 : 0),
          columns: w,
          rows: h,
        };
        pi.restoreRect = { ...pi.rect };
      }

      const voice = this.windows.get("voice");
      if (voice) {
        const w = clamp(44, Math.min(voice.minWidth, desktop.columns), desktop.columns - 2);
        const h = clamp(15, Math.min(voice.minHeight, desktop.rows), desktop.rows - 1);
        voice.rect = {
          x: desktop.x + Math.max(2, Math.floor((desktop.columns - w) / 2) - 8),
          y: desktop.y + 2,
          columns: w,
          rows: h,
        };
        voice.restoreRect = { ...voice.rect };
      }

      const taskmgr = this.windows.get("taskmgr");
      if (taskmgr) {
        const w = clamp(46, Math.min(taskmgr.minWidth, desktop.columns), desktop.columns - 2);
        const h = clamp(16, Math.min(taskmgr.minHeight, desktop.rows), desktop.rows - 1);
        taskmgr.rect = {
          x: desktop.x + Math.max(2, Math.floor((desktop.columns - w) / 2)),
          y: desktop.y + 3,
          columns: w,
          rows: h,
        };
        taskmgr.restoreRect = { ...taskmgr.rect };
      }

      const explorer = this.windows.get("explorer");
      if (explorer) {
        const w = clamp(52, Math.min(explorer.minWidth, desktop.columns), desktop.columns - 2);
        const h = clamp(18, Math.min(explorer.minHeight, desktop.rows), desktop.rows - 2);
        explorer.rect = {
          x: desktop.x + Math.max(2, Math.min(14, desktop.columns - w - 1)),
          y: desktop.y + 2,
          columns: w,
          rows: h,
        };
        explorer.restoreRect = { ...explorer.rect };
      }
      return;
    }

    // Clamp every window cleanly inside resized desktop bounds
    for (const win of this.windows.values()) {
      if (win.maximized) {
        win.rect = { ...desktop };
      } else {
        const w = clamp(win.rect.columns, Math.min(win.minWidth, desktop.columns), desktop.columns);
        const h = clamp(win.rect.rows, Math.min(win.minHeight, desktop.rows), desktop.rows);
        const x = clamp(win.rect.x, desktop.x, desktop.x + desktop.columns - w);
        const y = clamp(win.rect.y, desktop.y, desktop.y + desktop.rows - h);
        win.rect = { x, y, columns: w, rows: h };
      }
    }
  }

  /** Record the latest rendered titlebar button hitboxes for a window. */
  setTitlebarHits(id: Win95WindowId, hits: TitlebarHits): void {
    this.titlebarHits.set(id, hits);
  }

  /** Record the latest taskbar button rectangles (used as targets for wireframe zoom). */
  setTaskbarButtonRects(buttons: ReadonlyArray<{ id: string; rect: Rect }>): void {
    this.taskbarButtonRects.clear();
    for (const btn of buttons) {
      this.taskbarButtonRects.set(btn.id, btn.rect);
    }
  }

  getWindow(id: Win95WindowId): ManagedWindow | undefined {
    return this.windows.get(id);
  }

  setWindowTitle(id: Win95WindowId, title: string): void {
    const win = this.windows.get(id);
    if (win) {
      win.title = title;
    }
  }

  /** Return all open windows (including minimized) in deterministic taskbar order. */
  getOpenWindows(): ManagedWindow[] {
    const order: Win95WindowId[] = ["pi", "explorer", "voice", "taskmgr"];
    const result: ManagedWindow[] = [];
    for (const id of order) {
      const win = this.windows.get(id);
      if (win?.open) {
        result.push(win);
      }
    }
    return result;
  }

  /** Return visible (open and non-minimized) windows sorted back-to-front by zIndex. */
  getVisibleWindows(): ManagedWindow[] {
    return [...this.windows.values()]
      .filter((win) => win.open && !win.minimized)
      .sort((a, b) => a.zIndex - b.zIndex);
  }

  /** Return the topmost active visible window, or null if all are minimized. */
  getActiveWindow(): ManagedWindow | null {
    const visible = this.getVisibleWindows();
    return visible.length > 0 ? (visible[visible.length - 1] ?? null) : null;
  }

  /** Open (if closed), restore (if minimized), and raise window to front. */
  focusWindow(id: Win95WindowId, animateRestore = true): void {
    const win = this.windows.get(id);
    if (!win) {
      return;
    }
    const wasMinimized = win.minimized;
    win.open = true;
    win.minimized = false;
    this.zCounter += 1;
    win.zIndex = this.zCounter;

    if (wasMinimized && animateRestore) {
      const targetBtn = this.taskbarButtonRects.get(id) ?? {
        x: 12,
        y: win.rect.y + win.rect.rows,
        columns: 14,
        rows: 1,
      };
      this.startZoom(id, targetBtn, win.rect);
    }
  }

  /** Minimize window into its Taskbar button with a 180ms Win95 wireframe zoom animation. */
  minimizeWindow(id: Win95WindowId): void {
    const win = this.windows.get(id);
    if (!win?.open || win.minimized) {
      return;
    }
    const targetBtn = this.taskbarButtonRects.get(id) ?? {
      x: 12,
      y: win.rect.y + win.rect.rows,
      columns: 14,
      rows: 1,
    };
    this.startZoom(id, win.rect, targetBtn);
    win.minimized = true;
    if (this.drag?.id === id) {
      this.drag = null;
    }
  }

  /** Toggle maximize / restore for a window. */
  toggleMaximize(id: Win95WindowId, desktop: Rect): void {
    const win = this.windows.get(id);
    if (!win?.open) {
      return;
    }
    if (win.maximized) {
      win.maximized = false;
      win.rect = { ...win.restoreRect };
    } else {
      win.restoreRect = { ...win.rect };
      win.maximized = true;
      win.rect = { ...desktop };
    }
    this.focusWindow(id, false);
  }

  /** Close a closable window (or minimize PI.EXE if non-closable). */
  closeWindow(id: Win95WindowId): void {
    const win = this.windows.get(id);
    if (!win) {
      return;
    }
    if (!win.closable) {
      this.minimizeWindow(id);
      return;
    }
    win.open = false;
    win.minimized = false;
    if (this.drag?.id === id) {
      this.drag = null;
    }
  }

  /** Toggle a window from its taskbar button (minimize if active, otherwise focus/restore). */
  toggleFromTaskbar(id: Win95WindowId): void {
    const win = this.windows.get(id);
    if (!win) {
      return;
    }
    const active = this.getActiveWindow();
    if (win.open && !win.minimized && active?.id === id) {
      this.minimizeWindow(id);
    } else {
      this.focusWindow(id, true);
    }
  }

  /** Cycle focus to the next open window (Alt+Tab style). */
  cycleWindows(): void {
    const open = this.getOpenWindows();
    if (open.length === 0) {
      return;
    }
    const active = this.getActiveWindow();
    if (!active) {
      const first = open[0];
      if (first) {
        this.focusWindow(first.id, true);
      }
      return;
    }
    const idx = open.findIndex((w) => w.id === active.id);
    const next = open[(idx + 1) % open.length];
    if (next) {
      this.focusWindow(next.id, true);
    }
  }

  private startZoom(id: Win95WindowId, from: Rect, to: Rect): void {
    const transition = createTransition(0, { duration: 180, easing: easeOut });
    transition.to(1);
    this.zooms = this.zooms.filter((z) => z.id !== id);
    this.zooms.push({ id, from: { ...from }, to: { ...to }, transition });
  }

  /** Returns true if any wireframe zoom animation is currently in flight. */
  hasActiveZoom(): boolean {
    return this.zooms.length > 0;
  }

  /** Render any active minimize/restore wireframe zoom outlines on top of the desktop. */
  renderZoomAnimations(frame: Frame): void {
    if (this.zooms.length === 0) {
      return;
    }
    const remaining: ZoomAnimation[] = [];
    for (const anim of this.zooms) {
      const t = anim.transition.update(frame);
      // Draw 2 trailing wireframe outlines for authentic Win95 zoom feel
      const trail = Math.max(0, t - 0.16);
      drawWireframeRect(frame, lerpRect(anim.from, anim.to, trail));
      drawWireframeRect(frame, lerpRect(anim.from, anim.to, t));
      if (anim.transition.moving) {
        remaining.push(anim);
      }
    }
    this.zooms = remaining;
  }

  /** Hit-test the visible window stack from topmost to bottommost. */
  hitTest(x: number, y: number): WindowHit {
    const visible = this.getVisibleWindows();
    for (let i = visible.length - 1; i >= 0; i--) {
      const win = visible[i];
      if (!win || !pointInRect(x, y, win.rect)) {
        continue;
      }
      const hits = this.titlebarHits.get(win.id);
      if (hits) {
        if (pointInRect(x, y, hits.close)) {
          return { kind: "close", id: win.id };
        }
        if (pointInRect(x, y, hits.maximize)) {
          return { kind: "maximize", id: win.id };
        }
        if (pointInRect(x, y, hits.minimize)) {
          return { kind: "minimize", id: win.id };
        }
        if (pointInRect(x, y, hits.bar)) {
          return { kind: "titlebar", id: win.id };
        }
      }
      return { kind: "body", id: win.id };
    }
    return { kind: "none" };
  }

  /** Begin dragging a window from pointer `(x, y)`. */
  startDrag(id: Win95WindowId, x: number, y: number): void {
    const win = this.windows.get(id);
    if (!win || win.maximized) {
      return;
    }
    this.focusWindow(id, false);
    this.drag = {
      id,
      offsetX: x - win.rect.x,
      offsetY: y - win.rect.y,
    };
  }

  /** Update dragged window position clamped to desktop bounds. */
  updateDrag(x: number, y: number, desktop: Rect): boolean {
    if (!this.drag) {
      return false;
    }
    const win = this.windows.get(this.drag.id);
    if (!win) {
      this.drag = null;
      return false;
    }
    const nextX = clamp(
      x - this.drag.offsetX,
      desktop.x,
      desktop.x + desktop.columns - win.rect.columns,
    );
    const nextY = clamp(y - this.drag.offsetY, desktop.y, desktop.y + desktop.rows - win.rect.rows);
    win.rect = { ...win.rect, x: nextX, y: nextY };
    win.restoreRect = { ...win.rect };
    return true;
  }

  /** End any active drag operation. */
  endDrag(): boolean {
    if (!this.drag) {
      return false;
    }
    this.drag = null;
    return true;
  }

  isDragging(): boolean {
    return this.drag !== null;
  }
}
