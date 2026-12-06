import {
  type Component,
  isFocusable,
  type OverlayBounds,
  type OverlayHandle,
  type OverlayOptions,
  type OverlayUnfocusOptions,
  type Terminal,
  type TerminalColorScheme,
  type TerminalColors,
  type TUI,
  type TuiInputListener,
  type TuiMode,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  type TuiStopOptions,
} from "@earendil-works/pi-tui";
import type { ExtensionOverlayEntry } from "../state/types.ts";

/** Virtual terminal backing `ShimTUI` while `vercel-labs/tui` owns the real TTY. */
export class ShimTerminal implements Terminal {
  private _columns: number;
  private _rows: number;
  private onResizeCb?: () => void;
  private onTitleChange?: (title: string) => void;

  constructor(
    options: { columns?: number; rows?: number; onTitleChange?: (title: string) => void } = {},
  ) {
    this._columns = Math.max(1, options.columns ?? 80);
    this._rows = Math.max(1, options.rows ?? 24);
    this.onTitleChange = options.onTitleChange;
  }

  get columns(): number {
    return this._columns;
  }

  get rows(): number {
    return this._rows;
  }

  get kittyProtocolActive(): boolean {
    return false;
  }

  resize(columns: number, rows: number): void {
    const nextCols = Math.max(1, Math.floor(columns));
    const nextRows = Math.max(1, Math.floor(rows));
    if (nextCols === this._columns && nextRows === this._rows) {
      return;
    }
    this._columns = nextCols;
    this._rows = nextRows;
    this.onResizeCb?.();
  }

  start(_onInput: (data: string) => void, onResize: () => void): void {
    this.onResizeCb = onResize;
  }

  stop(): void {
    this.onResizeCb = undefined;
  }

  async drainInput(_maxMs?: number, _idleMs?: number): Promise<void> {}

  write(_data: string): void {}

  moveBy(_lines: number): void {}

  hideCursor(): void {}

  showCursor(): void {}

  clearLine(): void {}

  clearFromCursor(): void {}

  clearScreen(): void {}

  setTitle(title: string): void {
    this.onTitleChange?.(title);
  }

  setProgress(_active: boolean): void {}

  setProgramStatus(_status: Parameters<Terminal["setProgramStatus"]>[0]): void {}
}

export interface ShimTUIOptions {
  columns?: number;
  rows?: number;
  onRequestRender?: (force: boolean) => void;
  onOverlayChange?: (overlays: ExtensionOverlayEntry[]) => void;
  onTitleChange?: (title: string) => void;
}

interface InternalOverlayRecord {
  entry: ExtensionOverlayEntry;
  preFocus: Component | null;
  removed: boolean;
}

/**
 * Lightweight `@earendil-works/pi-tui` `TUI` shim so any Pi built-in selector
 * or extension component can mount, manage overlays, receive input, and request
 * redraws inside `vercel-labs/tui`.
 */
export class ShimTUI implements TUI {
  readonly mode: TuiMode = "fullscreen";
  children: Component[] = [];
  terminal: ShimTerminal;
  onDebug?: () => void;

  private _fullRedraws = 0;
  private showHardwareCursor = true;
  private clearOnShrink = false;
  private focusedComponent: Component | null = null;
  private inputListeners: TuiInputListener[] = [];
  private colorSchemeListeners = new Set<(scheme: TerminalColorScheme) => void>();
  private overlayRecords: InternalOverlayRecord[] = [];
  private overlayCounter = 1;
  private focusOrderCounter = 1;

  private readonly onRequestRenderCb?: (force: boolean) => void;
  private readonly onOverlayChangeCb?: (overlays: ExtensionOverlayEntry[]) => void;

  constructor(options: ShimTUIOptions = {}) {
    this.terminal = new ShimTerminal({
      columns: options.columns,
      rows: options.rows,
      onTitleChange: options.onTitleChange,
    });
    this.onRequestRenderCb = options.onRequestRender;
    this.onOverlayChangeCb = options.onOverlayChange;
  }

  get fullRedraws(): number {
    return this._fullRedraws;
  }

  /** Update virtual terminal size and invalidate mounted components. */
  resize(columns: number, rows: number): void {
    this.terminal.resize(columns, rows);
    this.invalidate();
    this.requestRender(true);
  }

  addChild(component: Component): void {
    this.children.push(component);
    this.requestRender();
  }

  removeChild(component: Component): void {
    const idx = this.children.indexOf(component);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      this.requestRender();
    }
  }

  clear(): void {
    this.children = [];
    this.requestRender();
  }

  invalidate(): void {
    for (const child of this.children) {
      child.invalidate();
    }
    for (const record of this.overlayRecords) {
      record.entry.component.invalidate();
    }
  }

  render(width: number): readonly string[] {
    const lines: string[] = [];
    for (const child of this.children) {
      lines.push(...child.render(width));
    }
    return lines;
  }

  getShowHardwareCursor(): boolean {
    return this.showHardwareCursor;
  }

  setShowHardwareCursor(enabled: boolean): void {
    this.showHardwareCursor = enabled;
  }

  getClearOnShrink(): boolean {
    return this.clearOnShrink;
  }

  setClearOnShrink(enabled: boolean): void {
    this.clearOnShrink = enabled;
  }

  getFocusedComponent(): Component | null {
    return this.focusedComponent;
  }

  setFocus(component: Component | null): void {
    if (this.focusedComponent === component) {
      return;
    }
    if (isFocusable(this.focusedComponent)) {
      this.focusedComponent.focused = false;
    }
    this.focusedComponent = component;
    if (isFocusable(component)) {
      component.focused = true;
    }
    this.requestRender();
  }

  private emitOverlays(): void {
    const active = this.overlayRecords
      .filter((record) => !record.removed)
      .sort((a, b) => a.entry.focusOrder - b.entry.focusOrder)
      .map((record) => record.entry);
    this.onOverlayChangeCb?.(active);
  }

  private getTopmostVisibleCapturingOverlay(): InternalOverlayRecord | undefined {
    let best: InternalOverlayRecord | undefined;
    for (const record of this.overlayRecords) {
      if (record.removed || record.entry.hidden || record.entry.nonCapturing) {
        continue;
      }
      if (
        record.entry.options?.visible &&
        !record.entry.options.visible(this.terminal.columns, this.terminal.rows)
      ) {
        continue;
      }
      if (!best || record.entry.focusOrder > best.entry.focusOrder) {
        best = record;
      }
    }
    return best;
  }

  showOverlay(component: Component, options?: OverlayOptions): OverlayHandle {
    const id = `overlay-${this.overlayCounter++}`;
    const nonCapturing = options?.nonCapturing ?? false;
    const preFocus = this.focusedComponent;
    const record: InternalOverlayRecord = {
      entry: {
        id,
        component,
        options,
        hidden: false,
        nonCapturing,
        focusOrder: this.focusOrderCounter++,
      },
      preFocus,
      removed: false,
    };

    this.overlayRecords.push(record);
    if (!nonCapturing) {
      this.setFocus(component);
    }
    this.emitOverlays();
    this.requestRender();

    const releaseFocus = (explicit?: OverlayUnfocusOptions): void => {
      if (explicit) {
        this.setFocus(explicit.target);
        return;
      }
      if (this.focusedComponent !== component) {
        return;
      }
      const nextOverlay = this.getTopmostVisibleCapturingOverlay();
      if (nextOverlay && nextOverlay.entry.component !== component) {
        this.setFocus(nextOverlay.entry.component);
      } else {
        this.setFocus(record.preFocus);
      }
    };

    return {
      hide: () => {
        if (record.removed) {
          return;
        }
        record.removed = true;
        this.overlayRecords = this.overlayRecords.filter((item) => item !== record);
        releaseFocus();
        this.emitOverlays();
        this.requestRender();
      },
      setHidden: (hidden: boolean) => {
        if (record.removed || record.entry.hidden === hidden) {
          return;
        }
        record.entry.hidden = hidden;
        if (hidden) {
          releaseFocus();
        } else if (!record.entry.nonCapturing) {
          record.entry.focusOrder = this.focusOrderCounter++;
          this.setFocus(component);
        }
        this.emitOverlays();
        this.requestRender();
      },
      isHidden: () => record.removed || record.entry.hidden,
      focus: () => {
        if (record.removed || record.entry.hidden) {
          return;
        }
        record.entry.focusOrder = this.focusOrderCounter++;
        this.setFocus(component);
        this.emitOverlays();
        this.requestRender();
      },
      unfocus: (unfocusOptions?: OverlayUnfocusOptions) => {
        releaseFocus(unfocusOptions);
        this.requestRender();
      },
      isFocused: () =>
        !record.removed && !record.entry.hidden && this.focusedComponent === component,
      getBounds: () => record.entry.bounds,
    };
  }

  hideOverlay(): void {
    const top = this.overlayRecords[this.overlayRecords.length - 1];
    if (!top) {
      return;
    }
    top.removed = true;
    this.overlayRecords.pop();
    const next = this.getTopmostVisibleCapturingOverlay();
    this.setFocus(next ? next.entry.component : top.preFocus);
    this.emitOverlays();
    this.requestRender();
  }

  hasOverlay(): boolean {
    return this.overlayRecords.some((record) => {
      if (record.removed || record.entry.hidden) {
        return false;
      }
      if (record.entry.options?.visible) {
        return record.entry.options.visible(this.terminal.columns, this.terminal.rows);
      }
      return true;
    });
  }

  /** Return all currently active overlays sorted back-to-front by `focusOrder`. */
  getOverlays(): ExtensionOverlayEntry[] {
    return this.overlayRecords
      .filter((record) => !record.removed)
      .sort((a, b) => a.entry.focusOrder - b.entry.focusOrder)
      .map((record) => record.entry);
  }

  /** Update the rendered screen bounds of an overlay so `OverlayHandle.getBounds()` stays accurate. */
  setOverlayBounds(id: string, bounds: OverlayBounds | undefined): void {
    const record = this.overlayRecords.find((item) => item.entry.id === id);
    if (record) {
      record.entry.bounds = bounds;
    }
  }

  start(): void {}

  stop(_options?: TuiStopOptions): void {}

  renderNow(force = false): void {
    if (force) {
      this._fullRedraws += 1;
    }
    this.onRequestRenderCb?.(force);
  }

  requestRender(force = false): void {
    if (force) {
      this._fullRedraws += 1;
    }
    this.onRequestRenderCb?.(force);
  }

  addInputListener(listener: TuiInputListener): () => void {
    this.inputListeners.push(listener);
    return () => {
      this.removeInputListener(listener);
    };
  }

  removeInputListener(listener: TuiInputListener): void {
    const idx = this.inputListeners.indexOf(listener);
    if (idx >= 0) {
      this.inputListeners.splice(idx, 1);
    }
  }

  /**
   * Forward raw VT keyboard input through registered `TuiInputListener`s and then
   * into the currently focused component or topmost capturing overlay.
   */
  dispatchInput(rawData: string): boolean {
    let data = rawData;
    for (const listener of [...this.inputListeners]) {
      const result = listener(data);
      if (result?.consume) {
        return true;
      }
      if (result?.data !== undefined) {
        data = result.data;
      }
    }

    const target =
      this.focusedComponent ?? this.getTopmostVisibleCapturingOverlay()?.entry.component;
    if (target?.handleInput) {
      target.handleInput(data);
      this.requestRender();
      return true;
    }
    return false;
  }

  /** Forward a normalized `TuiMouseEvent` to a specific component or the focused target. */
  dispatchMouse(event: TuiMouseEvent, component?: Component): TuiMouseEventResult | undefined {
    const target =
      component ??
      this.focusedComponent ??
      this.getTopmostVisibleCapturingOverlay()?.entry.component;
    if (!target?.handleMouse) {
      return undefined;
    }
    const result = target.handleMouse(event);
    if (result?.focus) {
      this.setFocus(target);
    }
    if (result?.render !== false && (result?.handled || result?.capture || result?.focus)) {
      this.requestRender();
    }
    return result;
  }

  onTerminalColorSchemeChange(listener: (scheme: TerminalColorScheme) => void): () => void {
    this.colorSchemeListeners.add(listener);
    return () => {
      this.colorSchemeListeners.delete(listener);
    };
  }

  setTerminalColorSchemeNotifications(_enabled: boolean): void {}

  setSuspendSignalHandler(_handler: (() => void) | undefined): void {}

  async queryTerminalColors(_options: {
    timeoutMs: number;
    onLateReply?: (colors: TerminalColors) => void;
  }): Promise<TerminalColors> {
    return {};
  }
}
