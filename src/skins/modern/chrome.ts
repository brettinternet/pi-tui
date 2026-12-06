import { basename } from "node:path";
import {
  center,
  createTextEditing,
  drawBox,
  drawMatches,
  drawMeter,
  drawSparkline,
  type Frame,
  findMatch,
  inset,
  type Key,
  matchesShortcut,
  paint,
  type Rect,
  type Spring,
  text,
  truncate,
  widthOf,
  wrap,
} from "tui";
import { blitAnsiLines } from "../../bridge/ansi-blit.ts";
import { tuiKeyToRawInput, tuiMouseToPiMouse } from "../../bridge/input-adapter.ts";
import { type AnimatedNumber, createAnimatedNumber, createSpring } from "../../state/motion.ts";
import type {
  AppState,
  DialogModalState,
  DrawerTab,
  ExtensionOverlayEntry,
  ExtensionWidgetEntry,
  PaletteItem,
  SkinActions,
  ToolCallState,
} from "../../state/types.ts";
import { MODERN_PALETTE, type ResolvedAccent, rectContains, toastAccent } from "./theme.ts";

function formatCompactTokens(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1)}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1)}k`;
  }
  return `${n}`;
}

function formatCost(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) {
    return "$0.00";
  }
  if (cost < 0.01) {
    return `$${cost.toFixed(4)}`;
  }
  return `$${cost.toFixed(2)}`;
}

function resolveWidgetLines(widget: ExtensionWidgetEntry, width: number): readonly string[] {
  if (widget.component) {
    try {
      return widget.component.render(Math.max(1, width));
    } catch {
      return [];
    }
  }
  return widget.lines ?? [];
}

function drawElevatedShadow(frame: Frame, rect: Rect): void {
  const shadowStyle = frame.styles.style({
    fg: MODERN_PALETTE.backdrop,
    bg: MODERN_PALETTE.backdrop,
  });
  const rightX = rect.x + rect.columns;
  if (rightX < frame.rect.columns) {
    paint(
      frame,
      {
        x: rightX,
        y: Math.min(frame.rect.rows, rect.y + 1),
        columns: Math.min(2, frame.rect.columns - rightX),
        rows: Math.max(0, Math.min(rect.rows, frame.rect.rows - rect.y - 1)),
      },
      shadowStyle,
    );
  }
  const bottomY = rect.y + rect.rows;
  if (bottomY < frame.rect.rows) {
    paint(
      frame,
      {
        x: Math.min(frame.rect.columns, rect.x + 2),
        y: bottomY,
        columns: Math.max(0, Math.min(rect.columns, frame.rect.columns - rect.x - 2)),
        rows: 1,
      },
      shadowStyle,
    );
  }
}

// -----------------------------------------------------------------------------
// 1. Minimal 1-Row Top Header Bar
// -----------------------------------------------------------------------------

export interface HeaderHitTargets {
  skinChipRect: Rect | null;
  drawerChipRect: Rect | null;
}

export function renderHeader(
  frame: Frame,
  rect: Rect,
  state: Readonly<AppState>,
  accent: ResolvedAccent,
): HeaderHitTargets {
  const hits: HeaderHitTargets = { skinChipRect: null, drawerChipRect: null };
  if (rect.columns <= 0 || rect.rows <= 0) {
    return hits;
  }

  paint(frame, rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.surface });

  // Left: phase indicator dot + model pill + optional thinking badge
  let cx = text(
    frame,
    rect.x + 1,
    rect.y,
    "●",
    { fg: accent.primary, bg: MODERN_PALETTE.surface, bold: true },
    rect,
  );

  const modelLabel = state.modelId ? truncate(state.modelId, 28) : "pi";
  cx = text(
    frame,
    cx + 1,
    rect.y,
    modelLabel,
    { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.surface, bold: true },
    rect,
  );

  if (state.thinkingLevel && state.thinkingLevel !== "off" && rect.columns >= 52) {
    const thinkPill = ` ◇ ${state.thinkingLevel} `;
    cx = text(
      frame,
      cx + 1,
      rect.y,
      thinkPill,
      { fg: "#a78bfa", bg: MODERN_PALETTE.elevated },
      rect,
    );
  }

  // Right: clickable [Win95] + [Inspector] chips + cwd/branch
  const drawerLabel = state.drawer.open ? " Inspector ◂ " : " Inspector ";
  const skinLabel = " Win95 ";
  const drawerW = widthOf(drawerLabel);
  const skinW = widthOf(skinLabel);

  let rightX = rect.x + rect.columns - 1;

  if (rightX - drawerW > cx + 2) {
    rightX -= drawerW;
    const dRect: Rect = { x: rightX, y: rect.y, columns: drawerW, rows: 1 };
    const hovered = rectContains(dRect, frame.pointer.x, frame.pointer.y);
    text(
      frame,
      rightX,
      rect.y,
      drawerLabel,
      {
        fg: state.drawer.open
          ? accent.glow
          : hovered
            ? MODERN_PALETTE.ink
            : MODERN_PALETTE.secondary,
        bg: hovered || state.drawer.open ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.elevated,
      },
      rect,
    );
    hits.drawerChipRect = dRect;
    rightX -= 1;
  }

  if (rightX - skinW > cx + 2) {
    rightX -= skinW;
    const sRect: Rect = { x: rightX, y: rect.y, columns: skinW, rows: 1 };
    const hovered = rectContains(sRect, frame.pointer.x, frame.pointer.y);
    text(
      frame,
      rightX,
      rect.y,
      skinLabel,
      {
        fg: hovered ? MODERN_PALETTE.ink : MODERN_PALETTE.secondary,
        bg: hovered ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.elevated,
      },
      rect,
    );
    hits.skinChipRect = sRect;
    rightX -= 2;
  }

  // Cwd basename + git branch in remaining middle-right space
  const availMid = rightX - (cx + 2);
  if (availMid >= 10) {
    const dirName = basename(state.cwd || ".") || state.cwd;
    const loc = state.gitBranch ? `${dirName}  ⎇ ${state.gitBranch}` : dirName;
    const clippedLoc = truncate(loc, availMid);
    const locX = rightX - widthOf(clippedLoc);
    text(
      frame,
      locX,
      rect.y,
      clippedLoc,
      { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface },
      rect,
    );
  }

  return hits;
}

// -----------------------------------------------------------------------------
// 2. Spring-Sliding Right Inspector Drawer
// -----------------------------------------------------------------------------

const DRAWER_TABS: readonly { id: DrawerTab; label: string }[] = [
  { id: "session", label: "Session" },
  { id: "tools", label: "Tools" },
  { id: "context", label: "Context" },
  { id: "diff", label: "Diff" },
];

export interface InspectorDrawer {
  widthFor(frame: Frame, state: Readonly<AppState>, totalColumns: number): number;
  render(frame: Frame, rect: Rect, state: Readonly<AppState>, accent: ResolvedAccent): void;
  handleClick(x: number, y: number, actions: SkinActions): boolean;
  reset(): void;
}

export function createInspectorDrawer(): InspectorDrawer {
  const slideSpring = createSpring(0, { stiffness: 210, damping: 26, precision: 0.005 });
  let tabHits: Array<{ rect: Rect; tab: DrawerTab }> = [];
  let toolHits: Array<{ rect: Rect; toolId: string }> = [];

  function collectTools(state: Readonly<AppState>): ToolCallState[] {
    const out: ToolCallState[] = [];
    for (const item of state.transcript) {
      if (item.kind === "tool") {
        out.push(item.tool);
      }
    }
    return out;
  }

  return {
    widthFor(frame, state, totalColumns) {
      const target = state.drawer.open ? 1 : 0;
      if (slideSpring.target !== target) {
        slideSpring.to(target);
      }
      const progress = Math.max(0, Math.min(1, slideSpring.update(frame)));
      if (progress <= 0.005 && !slideSpring.moving) {
        return 0;
      }
      const desired = Math.max(
        22,
        Math.min(state.drawer.width || 36, Math.floor(totalColumns * 0.42)),
      );
      return Math.min(totalColumns - 20, Math.round(progress * desired));
    },

    render(frame, rect, state, accent) {
      tabHits = [];
      toolHits = [];
      if (rect.columns < 6 || rect.rows < 3) {
        return;
      }

      paint(frame, rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.surface });

      // Crisp 1-col left divider
      for (let r = 0; r < rect.rows; r++) {
        text(
          frame,
          rect.x,
          rect.y + r,
          "│",
          { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.surface },
          rect,
        );
      }

      const inner: Rect = {
        x: rect.x + 2,
        y: rect.y,
        columns: Math.max(1, rect.columns - 3),
        rows: rect.rows,
      };

      // Row 0: Clickable Tab Bar
      let tx = inner.x;
      for (const tab of DRAWER_TABS) {
        const active = state.drawer.tab === tab.id;
        const label = ` ${tab.label} `;
        const w = widthOf(label);
        if (tx + w > inner.x + inner.columns + 1) {
          break;
        }
        const tRect: Rect = { x: tx, y: inner.y, columns: w, rows: 1 };
        const hovered = rectContains(tRect, frame.pointer.x, frame.pointer.y);
        text(
          frame,
          tx,
          inner.y,
          label,
          {
            fg: active ? accent.glow : hovered ? MODERN_PALETTE.ink : MODERN_PALETTE.muted,
            bg: active ? MODERN_PALETTE.elevated : MODERN_PALETTE.surface,
            bold: active,
          },
          inner,
        );
        tabHits.push({ rect: tRect, tab: tab.id });
        tx += w;
      }

      // Row 1: Hairline separator
      text(
        frame,
        inner.x,
        inner.y + 1,
        "─".repeat(inner.columns),
        { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.surface },
        inner,
      );

      let row = inner.y + 3;
      const maxRow = inner.y + inner.rows;

      const drawKv = (
        label: string,
        value: string,
        valueColor: `#${string}` = MODERN_PALETTE.ink,
      ) => {
        if (row >= maxRow) {
          return;
        }
        const lx = text(
          frame,
          inner.x,
          row,
          `${label} `,
          { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface },
          inner,
        );
        const avail = Math.max(0, inner.x + inner.columns - lx);
        text(
          frame,
          lx,
          row,
          truncate(value, avail),
          { fg: valueColor, bg: MODERN_PALETTE.surface },
          inner,
        );
        row += 1;
      };

      if (state.drawer.tab === "session") {
        drawKv("Phase", state.phase, accent.glow);
        drawKv("Model", state.modelId ?? "—");
        drawKv("Provider", state.provider ?? "—", MODERN_PALETTE.secondary);
        drawKv("Thinking", state.thinkingLevel);
        drawKv("Branch", state.gitBranch ?? "—", MODERN_PALETTE.secondary);
        drawKv("Turns", String(state.metrics.turnCount));
        drawKv("Tools", String(state.metrics.toolCallCount));
        if (state.sessionName || state.sessionId) {
          drawKv("Session", state.sessionName ?? state.sessionId ?? "—", MODERN_PALETTE.muted);
        }
        if (state.live.active) {
          drawKv("Voice", state.live.muted ? "muted" : state.live.phase, MODERN_PALETTE.success);
        }
      } else if (state.drawer.tab === "tools") {
        const tools = collectTools(state);
        if (tools.length === 0) {
          if (row < maxRow) {
            text(
              frame,
              inner.x,
              row,
              "No tool calls yet",
              { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface },
              inner,
            );
          }
        } else {
          for (let i = tools.length - 1; i >= 0 && row < maxRow; i--) {
            const tool = tools[i];
            if (!tool) {
              continue;
            }
            const icon = tool.status === "running" ? "◐" : tool.status === "error" ? "✗" : "✓";
            const iconColor =
              tool.status === "running"
                ? "#22d3ee"
                : tool.status === "error"
                  ? MODERN_PALETTE.error
                  : MODERN_PALETTE.success;
            const itemRect: Rect = { x: inner.x, y: row, columns: inner.columns, rows: 1 };
            const hovered = rectContains(itemRect, frame.pointer.x, frame.pointer.y);
            const bg = hovered ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.surface;
            paint(frame, itemRect, { fg: MODERN_PALETTE.ink, bg });
            const cx = text(
              frame,
              inner.x,
              row,
              `${icon} ${tool.name}`,
              { fg: iconColor, bg, bold: true },
              inner,
            );
            if (tool.argsSummary && cx + 2 < inner.x + inner.columns) {
              text(
                frame,
                cx + 1,
                row,
                truncate(tool.argsSummary, inner.x + inner.columns - cx - 1),
                { fg: MODERN_PALETTE.secondary, bg },
                inner,
              );
            }
            toolHits.push({ rect: itemRect, toolId: tool.id });
            row += 1;
          }
        }
      } else if (state.drawer.tab === "context") {
        const pct = Math.max(0, Math.min(100, state.metrics.contextPercent));
        drawKv("Context", `${Math.round(pct)}%`, pct > 80 ? MODERN_PALETTE.warning : accent.glow);
        if (row < maxRow) {
          drawMeter(frame, { x: inner.x, y: row, columns: inner.columns, rows: 1 }, pct / 100, {
            style: {
              fg: pct > 80 ? MODERN_PALETTE.warning : accent.primary,
              bg: MODERN_PALETTE.surface,
            },
            track: { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.surface },
          });
          row += 2;
        }
        drawKv("Input", formatCompactTokens(state.metrics.inputTokens));
        drawKv("Output", formatCompactTokens(state.metrics.outputTokens));
        drawKv(
          "Cache R",
          formatCompactTokens(state.metrics.cacheReadTokens),
          MODERN_PALETTE.secondary,
        );
        drawKv("Total", formatCompactTokens(state.metrics.totalTokens));
        drawKv("Cost", formatCost(state.metrics.cost), MODERN_PALETTE.success);
        if (state.metrics.velocityHistory.length > 0 && row + 2 < maxRow) {
          row += 1;
          text(
            frame,
            inner.x,
            row,
            `Throughput (${state.metrics.tokensPerSec.toFixed(1)} tok/s)`,
            { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface },
            inner,
          );
          row += 1;
          drawSparkline(
            frame,
            { x: inner.x, y: row, columns: inner.columns, rows: Math.min(2, maxRow - row) },
            state.metrics.velocityHistory,
            { style: { fg: accent.glow, bg: MODERN_PALETTE.surface } },
          );
        }
      } else if (state.drawer.tab === "diff") {
        const diffTools = collectTools(state).filter((t) => t.diff !== undefined);
        let totalAdded = 0;
        let totalRemoved = 0;
        for (const t of diffTools) {
          totalAdded += t.diff?.added ?? 0;
          totalRemoved += t.diff?.removed ?? 0;
        }
        drawKv("Changes", `+${totalAdded}  -${totalRemoved}`, MODERN_PALETTE.diffAdd);
        if (totalAdded + totalRemoved > 0 && row < maxRow) {
          drawMeter(
            frame,
            { x: inner.x, y: row, columns: inner.columns, rows: 1 },
            totalAdded / (totalAdded + totalRemoved),
            {
              style: { fg: MODERN_PALETTE.diffAdd, bg: MODERN_PALETTE.surface },
              track: { fg: MODERN_PALETTE.diffRemove, bg: MODERN_PALETTE.surface },
            },
          );
          row += 2;
        }
        if (diffTools.length === 0 && row < maxRow) {
          text(
            frame,
            inner.x,
            row,
            "No file edits yet",
            { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface },
            inner,
          );
        } else {
          for (const t of diffTools) {
            if (row >= maxRow) {
              break;
            }
            const add = t.diff?.added ?? 0;
            const rem = t.diff?.removed ?? 0;
            const summary = `+${add} -${rem}`;
            const label = truncate(
              t.argsSummary || t.name,
              Math.max(4, inner.columns - widthOf(summary) - 2),
            );
            text(
              frame,
              inner.x,
              row,
              label,
              { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.surface },
              inner,
            );
            text(
              frame,
              inner.x + inner.columns - widthOf(summary),
              row,
              summary,
              { fg: MODERN_PALETTE.diffAdd, bg: MODERN_PALETTE.surface },
              inner,
            );
            row += 1;
          }
        }
      }
    },

    handleClick(x, y, actions) {
      for (const hit of tabHits) {
        if (rectContains(hit.rect, x, y)) {
          actions.toggleDrawer(hit.tab);
          return true;
        }
      }
      for (const hit of toolHits) {
        if (rectContains(hit.rect, x, y)) {
          actions.toggleToolExpanded(hit.toolId);
          return true;
        }
      }
      return false;
    },

    reset() {
      slideSpring.set(0);
      tabHits = [];
      toolHits = [];
    },
  };
}

// -----------------------------------------------------------------------------
// 3. Rolling Telemetry Footer Odometer
// -----------------------------------------------------------------------------

export interface TelemetryFooter {
  render(frame: Frame, rect: Rect, state: Readonly<AppState>, accent: ResolvedAccent): void;
  reset(): void;
}

export function createTelemetryFooter(): TelemetryFooter {
  const ctxPercent: AnimatedNumber = createAnimatedNumber(0, { duration: 240 });
  const totalTokens: AnimatedNumber = createAnimatedNumber(0, { duration: 260 });
  const costMilliCents: AnimatedNumber = createAnimatedNumber(0, { duration: 260 });

  return {
    render(frame, rect, state, accent) {
      if (rect.columns <= 0 || rect.rows <= 0) {
        return;
      }

      paint(frame, rect, { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.surface });

      ctxPercent.to(state.metrics.contextPercent);
      totalTokens.to(state.metrics.totalTokens);
      costMilliCents.to(state.metrics.cost * 10_000);

      const dispCtx = Math.round(ctxPercent.update(frame));
      const dispTok = totalTokens.update(frame);
      const dispCost = costMilliCents.update(frame) / 10_000;

      // Left: working message / retry / phase status + extension status pills
      let lx = rect.x + 1;
      const statusText = state.retry.active
        ? `retrying ${state.retry.attempt}/${state.retry.maxAttempts}`
        : state.workingVisible && state.workingMessage
          ? state.workingMessage
          : state.phase !== "idle"
            ? state.phase
            : state.live.active
              ? "voice live"
              : "ready";

      lx = text(
        frame,
        lx,
        rect.y,
        truncate(statusText, Math.max(8, Math.floor(rect.columns * 0.4))),
        {
          fg: state.phase === "idle" && !state.live.active ? MODERN_PALETTE.muted : accent.glow,
          bg: MODERN_PALETTE.surface,
        },
        rect,
      );

      // Extension statuses
      const statusEntries = Object.entries(state.statuses);
      const rightReserve = rect.columns >= 72 ? 42 : 28;
      for (const [, val] of statusEntries) {
        if (lx + 6 >= rect.x + rect.columns - rightReserve) {
          break;
        }
        const pill = truncate(val, Math.max(6, rect.x + rect.columns - rightReserve - lx - 2));
        lx = text(
          frame,
          lx + 2,
          rect.y,
          pill,
          { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.surface },
          rect,
        );
      }

      // Right: sparkline + velocity + rolling odometers
      const costStr = formatCost(dispCost);
      const tokStr = `${formatCompactTokens(dispTok)} tok`;
      const ctxStr = `ctx ${dispCtx}%`;
      const tpsStr =
        state.metrics.tokensPerSec > 0 ? `${state.metrics.tokensPerSec.toFixed(0)}t/s` : "";

      const parts = [tpsStr, ctxStr, tokStr, costStr].filter((p) => p.length > 0);
      const rightText = parts.join(" · ");
      const rightW = widthOf(rightText);
      const rightStart = Math.max(lx + 1, rect.x + rect.columns - rightW - 1);

      // Live velocity sparkline right before the metrics text
      const sparkCols = 8;
      if (state.metrics.velocityHistory.length > 0 && rightStart - sparkCols - 2 > lx + 1) {
        drawSparkline(
          frame,
          { x: rightStart - sparkCols - 2, y: rect.y, columns: sparkCols, rows: 1 },
          state.metrics.velocityHistory,
          { style: { fg: accent.glow, bg: MODERN_PALETTE.surface } },
        );
      }

      text(
        frame,
        rightStart,
        rect.y,
        rightText,
        { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.surface },
        rect,
      );
    },

    reset() {
      ctxPercent.set(0);
      totalTokens.set(0);
      costMilliCents.set(0);
    },
  };
}

// -----------------------------------------------------------------------------
// 4. Spring-Expanding Composer + Extension Widgets
// -----------------------------------------------------------------------------

export interface ComposerController {
  measureRows(
    frame: Frame,
    state: Readonly<AppState>,
    columns: number,
  ): {
    aboveRows: number;
    queueRows: number;
    inputRows: number;
    belowRows: number;
    totalRows: number;
  };
  render(
    frame: Frame,
    rect: Rect,
    state: Readonly<AppState>,
    actions: SkinActions,
    accent: ResolvedAccent,
    interactive: boolean,
  ): void;
  handleKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean;
  reset(): void;
}

export function createComposerController(): ComposerController {
  const heightSpring = createSpring(1, { stiffness: 260, damping: 26, precision: 0.01 });
  const editing = createTextEditing();
  let cursor = 0;
  let lastSyncedValue = "";

  function syncCursor(value: string): void {
    if (value !== lastSyncedValue) {
      cursor = value.length;
      lastSyncedValue = value;
    } else if (cursor > value.length) {
      cursor = value.length;
    }
  }

  function getWidgets(
    state: Readonly<AppState>,
    placement: "aboveEditor" | "belowEditor",
  ): ExtensionWidgetEntry[] {
    return state.widgets.filter((w) => w.placement === placement);
  }

  return {
    measureRows(frame, state, columns) {
      const safeCols = Math.max(8, columns - 4);
      const aboveWidgets = getWidgets(state, "aboveEditor");
      const belowWidgets = getWidgets(state, "belowEditor");

      let aboveRows = 0;
      for (const w of aboveWidgets) {
        aboveRows += Math.min(4, resolveWidgetLines(w, safeCols).length);
      }
      let belowRows = 0;
      for (const w of belowWidgets) {
        belowRows += Math.min(3, resolveWidgetLines(w, safeCols).length);
      }

      const queueRows = state.queue.steering.length > 0 || state.queue.followUp.length > 0 ? 1 : 0;

      let targetInputRows = 1;
      if (state.customEditor) {
        try {
          targetInputRows = Math.max(1, Math.min(6, state.customEditor.render(safeCols).length));
        } catch {
          targetInputRows = 1;
        }
      } else {
        const wrapped = wrap(state.editorText || " ", safeCols);
        targetInputRows = Math.max(1, Math.min(5, wrapped.length));
      }

      if (heightSpring.target !== targetInputRows) {
        heightSpring.to(targetInputRows);
      }
      const inputRows = Math.max(1, Math.min(6, Math.round(heightSpring.update(frame))));

      return {
        aboveRows,
        queueRows,
        inputRows,
        belowRows,
        totalRows: aboveRows + queueRows + inputRows + belowRows,
      };
    },

    render(frame, rect, state, _actions, accent, interactive) {
      if (rect.columns <= 0 || rect.rows <= 0) {
        return;
      }

      paint(frame, rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.canvas });

      let curY = rect.y;
      const bottomY = rect.y + rect.rows;

      // 1. aboveEditor extension widgets
      for (const widget of getWidgets(state, "aboveEditor")) {
        if (curY >= bottomY) {
          break;
        }
        const lines = resolveWidgetLines(widget, rect.columns - 2).slice(0, 4);
        if (lines.length > 0) {
          const rows = Math.min(lines.length, bottomY - curY);
          blitAnsiLines(
            frame,
            { x: rect.x + 1, y: curY, columns: Math.max(1, rect.columns - 2), rows },
            lines,
            {
              defaultFg: MODERN_PALETTE.secondary,
              defaultBg: MODERN_PALETTE.canvas,
              trackCursor: false,
            },
          );
          curY += rows;
        }
      }

      // 2. Queued steering / followUp pills
      if ((state.queue.steering.length > 0 || state.queue.followUp.length > 0) && curY < bottomY) {
        let qx = rect.x + 1;
        if (state.queue.steering.length > 0) {
          const pill = ` ↳ ${state.queue.steering.length} steering `;
          qx = text(
            frame,
            qx,
            curY,
            pill,
            { fg: MODERN_PALETTE.warning, bg: MODERN_PALETTE.elevated },
            rect,
          );
          qx += 1;
        }
        if (state.queue.followUp.length > 0) {
          const pill = ` ⏭ ${state.queue.followUp.length} follow-up `;
          text(
            frame,
            qx,
            curY,
            pill,
            { fg: MODERN_PALETTE.info, bg: MODERN_PALETTE.elevated },
            rect,
          );
        }
        curY += 1;
      }

      // Reserve space for belowEditor widgets
      const belowWidgets = getWidgets(state, "belowEditor");
      let belowNeeded = 0;
      const belowChunks: string[][] = [];
      for (const w of belowWidgets) {
        const lines = resolveWidgetLines(w, rect.columns - 2).slice(0, 3);
        if (lines.length > 0) {
          belowChunks.push(lines);
          belowNeeded += lines.length;
        }
      }

      const inputHeight = Math.max(1, bottomY - curY - belowNeeded);
      const inputRect: Rect = {
        x: rect.x,
        y: curY,
        columns: rect.columns,
        rows: Math.min(inputHeight, Math.max(0, bottomY - curY)),
      };

      if (inputRect.rows > 0) {
        if (state.customEditor) {
          try {
            const lines = state.customEditor.render(Math.max(1, inputRect.columns - 2));
            blitAnsiLines(
              frame,
              {
                x: inputRect.x + 1,
                y: inputRect.y,
                columns: Math.max(1, inputRect.columns - 2),
                rows: inputRect.rows,
              },
              lines,
              {
                defaultFg: MODERN_PALETTE.ink,
                defaultBg: MODERN_PALETTE.canvas,
                trackCursor: interactive,
              },
            );
          } catch {
            // Fall through silently
          }
        } else {
          // Prompt glyph
          text(
            frame,
            inputRect.x + 1,
            inputRect.y,
            "›",
            { fg: accent.glow, bg: MODERN_PALETTE.canvas, bold: true },
            inputRect,
          );

          const fieldRect: Rect = {
            x: inputRect.x + 3,
            y: inputRect.y,
            columns: Math.max(1, inputRect.columns - 4),
            rows: inputRect.rows,
          };

          syncCursor(state.editorText);
          const hasText = state.editorText.length > 0;
          const display = hasText ? state.editorText : "Ask anything…  (Ctrl+K commands)";
          const wrapped = wrap(display, fieldRect.columns);
          const visibleLines = wrapped.slice(Math.max(0, wrapped.length - fieldRect.rows));

          for (let i = 0; i < visibleLines.length; i++) {
            text(
              frame,
              fieldRect.x,
              fieldRect.y + i,
              visibleLines[i] ?? "",
              {
                fg: hasText ? MODERN_PALETTE.ink : MODERN_PALETTE.muted,
                bg: MODERN_PALETTE.canvas,
              },
              fieldRect,
            );
          }

          if (interactive) {
            if (!hasText) {
              frame.cursor = { x: fieldRect.x, y: fieldRect.y };
            } else {
              const beforeCursor = state.editorText.slice(0, cursor);
              const cursorWrapped = wrap(beforeCursor || " ", fieldRect.columns);
              const totalLines = wrapped.length;
              const startRow = Math.max(0, totalLines - fieldRect.rows);
              const cursorRow = Math.max(0, cursorWrapped.length - 1);
              const visRow = Math.min(fieldRect.rows - 1, Math.max(0, cursorRow - startRow));
              const lastLineText = beforeCursor.endsWith("\n")
                ? ""
                : (cursorWrapped[cursorWrapped.length - 1] ?? "");
              const cursorCol = Math.min(fieldRect.columns - 1, widthOf(lastLineText));
              frame.cursor = { x: fieldRect.x + cursorCol, y: fieldRect.y + visRow };
            }
          }
        }
      }

      curY += inputRect.rows;

      // 4. belowEditor extension widgets
      for (const lines of belowChunks) {
        if (curY >= bottomY) {
          break;
        }
        const rows = Math.min(lines.length, bottomY - curY);
        blitAnsiLines(
          frame,
          { x: rect.x + 1, y: curY, columns: Math.max(1, rect.columns - 2), rows },
          lines,
          {
            defaultFg: MODERN_PALETTE.muted,
            defaultBg: MODERN_PALETTE.canvas,
            trackCursor: false,
          },
        );
        curY += rows;
      }
    },

    handleKey(key, state, actions) {
      if (key.event === "release") {
        return false;
      }
      syncCursor(state.editorText);
      const value = state.editorText;

      if (key.name === "enter" && !key.shift && !key.alt && !key.ctrl) {
        const trimmed = value.trim();
        if (trimmed.length > 0) {
          cursor = 0;
          lastSyncedValue = "";
          actions.setEditorText("");
          if (trimmed.startsWith("/")) {
            actions.executeCommand(trimmed);
          } else {
            actions.submitPrompt(trimmed);
          }
        }
        return true;
      }

      if (key.name === "enter" || key.name === "newline" || matchesShortcut(key, "ctrl+j")) {
        const nextVal = `${value.slice(0, cursor)}\n${value.slice(cursor)}`;
        cursor += 1;
        lastSyncedValue = nextVal;
        actions.setEditorText(nextVal);
        return true;
      }

      if (key.name === "paste" && key.text.length > 0) {
        const normalized = key.text.replace(/\r\n|\r/g, "\n");
        const nextVal = `${value.slice(0, cursor)}${normalized}${value.slice(cursor)}`;
        cursor += normalized.length;
        lastSyncedValue = nextVal;
        actions.setEditorText(nextVal);
        return true;
      }

      // Edit current line with tui's readline-style createTextEditing
      const lineStart = cursor === 0 ? 0 : value.lastIndexOf("\n", cursor - 1) + 1;
      const nlAfter = value.indexOf("\n", cursor);
      const lineEnd = nlAfter < 0 ? value.length : nlAfter;

      if (cursor === lineStart && cursor > 0 && key.name === "backspace" && !key.ctrl && !key.alt) {
        const nextVal = `${value.slice(0, cursor - 1)}${value.slice(cursor)}`;
        cursor -= 1;
        lastSyncedValue = nextVal;
        actions.setEditorText(nextVal);
        return true;
      }

      const next = editing.edit(
        { value: value.slice(lineStart, lineEnd), cursor: cursor - lineStart },
        key,
      );
      if (next === null) {
        return false;
      }
      const nextVal = `${value.slice(0, lineStart)}${next.value}${value.slice(lineEnd)}`;
      cursor = lineStart + next.cursor;
      lastSyncedValue = nextVal;
      if (nextVal !== value) {
        actions.setEditorText(nextVal);
      }
      return true;
    },

    reset() {
      heightSpring.set(1);
      cursor = 0;
      lastSyncedValue = "";
    },
  };
}

// -----------------------------------------------------------------------------
// 4b. Slash-Command & Argument Autocomplete Popup
// -----------------------------------------------------------------------------

export interface AutocompletePopupController {
  render(
    frame: Frame,
    state: Readonly<AppState>,
    anchorBottomY: number,
    accent: ResolvedAccent,
  ): void;
  handleClick(x: number, y: number, actions: SkinActions): boolean;
  reset(): void;
}

/** Floating autocomplete menu anchored directly above the Modern composer. */
export function createAutocompletePopup(): AutocompletePopupController {
  let rowHits: Array<{ rect: Rect; index: number }> = [];
  let scrollOffset = 0;

  return {
    render(frame, state, anchorBottomY, accent) {
      rowHits = [];
      const ac = state.autocomplete;
      if (!ac.open || ac.items.length === 0) {
        scrollOffset = 0;
        return;
      }

      const maxVisible = Math.max(1, Math.min(8, anchorBottomY - 3, ac.items.length));
      if (ac.selectedIndex < scrollOffset) {
        scrollOffset = ac.selectedIndex;
      } else if (ac.selectedIndex >= scrollOffset + maxVisible) {
        scrollOffset = ac.selectedIndex - maxVisible + 1;
      }
      scrollOffset = Math.max(0, Math.min(scrollOffset, Math.max(0, ac.items.length - maxVisible)));

      const popupW = Math.max(28, Math.min(72, frame.rect.columns - 4));
      const popupH = maxVisible + 3; // border top + rows + hint footer + border bottom
      const popupY = Math.max(1, anchorBottomY - popupH - (anchorBottomY > popupH + 1 ? 1 : 0));
      const popupX = Math.max(1, Math.min(2, frame.rect.columns - popupW - 1));
      const boxRect: Rect = { x: popupX, y: popupY, columns: popupW, rows: popupH };

      drawElevatedShadow(frame, boxRect);
      paint(frame, boxRect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated });
      const inner = drawBox(frame.cells, boxRect, {
        border: "rounded",
        style: frame.styles.style({ fg: accent.primary, bg: MODERN_PALETTE.elevated }),
      });

      const isSlash = ac.prefix.startsWith("/") && !state.editorText.trimStart().includes(" ");
      for (let i = 0; i < maxVisible; i++) {
        const itemIdx = scrollOffset + i;
        const item = ac.items[itemIdx];
        if (!item) {
          break;
        }
        const active = itemIdx === ac.selectedIndex;
        const rowY = inner.y + i;
        const rowRect: Rect = { x: inner.x, y: rowY, columns: inner.columns, rows: 1 };
        const bg = active ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.elevated;
        paint(frame, rowRect, { fg: MODERN_PALETTE.ink, bg });

        const labelText = isSlash ? `/${item.label}` : item.label;
        const descBudget = item.description
          ? Math.max(0, inner.columns - widthOf(labelText) - 6)
          : 0;
        const prefixGlyph = active ? "› " : "  ";
        let cx = text(
          frame,
          inner.x + 1,
          rowY,
          prefixGlyph,
          { fg: active ? accent.glow : MODERN_PALETTE.muted, bg, bold: active },
          rowRect,
        );
        cx = text(
          frame,
          cx,
          rowY,
          truncate(labelText, Math.max(1, inner.columns - 3)),
          { fg: active ? accent.glow : MODERN_PALETTE.ink, bg, bold: active },
          rowRect,
        );
        if (item.description && descBudget >= 8) {
          const descStr = truncate(item.description, descBudget);
          const descX = Math.max(cx + 2, inner.x + inner.columns - widthOf(descStr) - 1);
          text(
            frame,
            descX,
            rowY,
            descStr,
            { fg: active ? MODERN_PALETTE.secondary : MODERN_PALETTE.muted, bg },
            rowRect,
          );
        }

        rowHits.push({ rect: rowRect, index: itemIdx });
      }

      // Compact footer hint row
      const hintY = inner.y + inner.rows - 1;
      if (hintY >= inner.y + maxVisible) {
        const counter = `${ac.selectedIndex + 1}/${ac.items.length}`;
        const hint = truncate(
          `${counter}  Tab complete · Enter ${isSlash ? "run" : "select"} · Esc dismiss`,
          Math.max(1, inner.columns - 2),
        );
        text(
          frame,
          inner.x + 1,
          hintY,
          hint,
          { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.elevated },
          inner,
        );
      }
    },

    handleClick(x, y, actions) {
      for (const hit of rowHits) {
        if (rectContains(hit.rect, x, y)) {
          actions.selectAutocomplete?.(hit.index);
          return true;
        }
      }
      return false;
    },

    reset() {
      rowHits = [];
      scrollOffset = 0;
    },
  };
}

// -----------------------------------------------------------------------------
// 5. Gliding Command Palette (inspired by tui's glide.ts)
// -----------------------------------------------------------------------------

export interface PaletteController {
  render(frame: Frame, state: Readonly<AppState>, accent: ResolvedAccent): void;
  handleKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean;
  reset(): void;
}

export function createPaletteController(): PaletteController {
  const glideSpring = createSpring(0, { stiffness: 320, damping: 28, precision: 0.01 });
  let localQuery = "";
  let selectedIndex = 0;
  let scrollTop = 0;
  let wasOpen = false;
  let modalRect: Rect | null = null;
  let itemHits: Array<{ rect: Rect; item: PaletteItem; index: number }> = [];

  function filterItems(items: readonly PaletteItem[], query: string): PaletteItem[] {
    if (!query.trim()) {
      return [...items];
    }
    return items.filter(
      (item) =>
        findMatch(item.label, query) >= 0 ||
        (item.description ? findMatch(item.description, query) >= 0 : false) ||
        (item.category ? findMatch(item.category, query) >= 0 : false),
    );
  }

  return {
    render(frame, state, accent) {
      if (!state.palette.open) {
        wasOpen = false;
        modalRect = null;
        itemHits = [];
        return;
      }

      if (!wasOpen) {
        wasOpen = true;
        localQuery = state.palette.query;
        selectedIndex = state.palette.selectedIndex;
        scrollTop = 0;
        glideSpring.set(0);
      }

      const filtered = filterItems(state.palette.items, localQuery);
      if (filtered.length === 0) {
        selectedIndex = 0;
      } else {
        selectedIndex = Math.max(0, Math.min(filtered.length - 1, selectedIndex));
      }

      const modalW = Math.max(32, Math.min(68, frame.rect.columns - 6));
      const maxVisible = Math.max(3, Math.min(10, frame.rect.rows - 8));
      const modalH = Math.min(frame.rect.rows - 2, maxVisible + 4);
      const boxRect = center(frame.rect, modalW, modalH);
      modalRect = boxRect;

      drawElevatedShadow(frame, boxRect);
      paint(frame, boxRect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated });
      const inner = drawBox(frame.cells, boxRect, {
        border: "rounded",
        style: frame.styles.style({ fg: accent.primary, bg: MODERN_PALETTE.elevated }),
        title: " Command Palette ",
        titleStyle: frame.styles.style({
          fg: accent.glow,
          bg: MODERN_PALETTE.elevated,
          bold: true,
        }),
      });

      // Query input bar
      const qx = text(
        frame,
        inner.x + 1,
        inner.y,
        "› ",
        { fg: accent.glow, bg: MODERN_PALETTE.elevated, bold: true },
        inner,
      );
      const queryDisplay = localQuery.length > 0 ? localQuery : "Type to filter commands…";
      const endX = text(
        frame,
        qx,
        inner.y,
        truncate(queryDisplay, Math.max(4, inner.columns - 4)),
        {
          fg: localQuery.length > 0 ? MODERN_PALETTE.ink : MODERN_PALETTE.muted,
          bg: MODERN_PALETTE.elevated,
        },
        inner,
      );
      frame.cursor = {
        x: Math.min(inner.x + inner.columns - 1, localQuery.length > 0 ? endX : qx),
        y: inner.y,
      };

      // Separator
      text(
        frame,
        inner.x,
        inner.y + 1,
        "─".repeat(inner.columns),
        { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.elevated },
        inner,
      );

      // Keep selected item in view
      const listRows = Math.max(1, inner.rows - 2);
      if (selectedIndex < scrollTop) {
        scrollTop = selectedIndex;
      } else if (selectedIndex >= scrollTop + listRows) {
        scrollTop = selectedIndex - listRows + 1;
      }

      const targetVisualRow = Math.max(0, selectedIndex - scrollTop);
      if (glideSpring.target !== targetVisualRow) {
        glideSpring.to(targetVisualRow);
      }
      const glideRow = Math.round(glideSpring.update(frame));

      itemHits = [];
      if (filtered.length === 0) {
        text(
          frame,
          inner.x + 1,
          inner.y + 2,
          "No matching commands",
          { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.elevated },
          inner,
        );
        return;
      }

      for (let i = 0; i < listRows; i++) {
        const idx = scrollTop + i;
        const item = filtered[idx];
        if (!item) {
          break;
        }
        const y = inner.y + 2 + i;
        const rowRect: Rect = { x: inner.x, y, columns: inner.columns, rows: 1 };
        const isGlided = i === glideRow;
        const isHovered = rectContains(rowRect, frame.pointer.x, frame.pointer.y);
        const bg = isGlided
          ? MODERN_PALETTE.elevatedHover
          : isHovered
            ? "#1b1f2b"
            : MODERN_PALETTE.elevated;

        paint(frame, rowRect, { fg: MODERN_PALETTE.ink, bg });
        itemHits.push({ rect: rowRect, item, index: idx });

        // Left gliding indicator bar
        text(frame, inner.x, y, isGlided ? "▎" : " ", { fg: accent.glow, bg, bold: true }, rowRect);

        // Right shortcut + category
        const shortcutW = item.shortcut ? widthOf(item.shortcut) + 2 : 0;
        const catW = item.category ? widthOf(item.category) + 2 : 0;
        const labelBudget = Math.max(8, inner.columns - shortcutW - catW - 4);
        const labelStr = truncate(item.label, labelBudget);

        drawMatches(
          frame,
          inner.x + 2,
          y,
          labelStr,
          localQuery,
          { fg: isGlided ? MODERN_PALETTE.ink : MODERN_PALETTE.secondary, bg, bold: isGlided },
          rowRect,
          { fg: "#fbbf24", bg, bold: true },
        );

        let rx = inner.x + inner.columns - 1;
        if (item.shortcut) {
          rx -= widthOf(item.shortcut);
          text(frame, rx, y, item.shortcut, { fg: MODERN_PALETTE.muted, bg }, rowRect);
          rx -= 2;
        }
        if (item.category && rx - widthOf(item.category) > inner.x + 2 + widthOf(labelStr) + 1) {
          rx -= widthOf(item.category);
          text(frame, rx, y, item.category, { fg: MODERN_PALETTE.subtle, bg }, rowRect);
        }
      }
    },

    handleKey(key, state, actions) {
      if (!state.palette.open) {
        return false;
      }

      if (key.name === "mouse" && key.mouse) {
        const m = key.mouse;
        if (m.action === "scroll-up") {
          selectedIndex = Math.max(0, selectedIndex - 1);
          return true;
        }
        if (m.action === "scroll-down") {
          const filtered = filterItems(state.palette.items, localQuery);
          selectedIndex = Math.min(Math.max(0, filtered.length - 1), selectedIndex + 1);
          return true;
        }
        if (m.action === "press" && m.button === "left") {
          for (const hit of itemHits) {
            if (rectContains(hit.rect, m.x, m.y)) {
              actions.closePalette();
              hit.item.action();
              return true;
            }
          }
          if (modalRect && !rectContains(modalRect, m.x, m.y)) {
            actions.closePalette();
            return true;
          }
        }
        return true;
      }

      if (key.name === "escape" || matchesShortcut(key, "ctrl+k")) {
        actions.closePalette();
        return true;
      }

      const filtered = filterItems(state.palette.items, localQuery);

      if (key.name === "up" || matchesShortcut(key, "ctrl+p")) {
        if (filtered.length > 0) {
          selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
        }
        return true;
      }
      if (key.name === "down" || matchesShortcut(key, "ctrl+n")) {
        if (filtered.length > 0) {
          selectedIndex = (selectedIndex + 1) % filtered.length;
        }
        return true;
      }
      if (key.name === "enter") {
        const chosen = filtered[selectedIndex];
        actions.closePalette();
        if (chosen) {
          chosen.action();
        }
        return true;
      }
      if (key.name === "backspace") {
        localQuery = localQuery.slice(0, -1);
        selectedIndex = 0;
        return true;
      }
      if (key.name === "char" && !key.ctrl && !key.alt && key.text.length > 0) {
        localQuery += key.text;
        selectedIndex = 0;
        return true;
      }

      return true;
    },

    reset() {
      glideSpring.set(0);
      localQuery = "";
      selectedIndex = 0;
      scrollTop = 0;
      wasOpen = false;
      modalRect = null;
      itemHits = [];
    },
  };
}

// -----------------------------------------------------------------------------
// 6. Bridged Extension Dialogs & Overlays
// -----------------------------------------------------------------------------

export interface ModalController {
  renderDialog(frame: Frame, dialog: DialogModalState, accent: ResolvedAccent): void;
  handleDialogKey(key: Key, dialog: DialogModalState, actions: SkinActions): boolean;
  renderOverlays(
    frame: Frame,
    overlays: readonly ExtensionOverlayEntry[],
    accent: ResolvedAccent,
  ): void;
  handleOverlayKey(
    key: Key,
    overlays: readonly ExtensionOverlayEntry[],
    actions: SkinActions,
  ): boolean;
}

export function createModalController(): ModalController {
  let dialogId = "";
  let selectIdx = 0;
  let confirmBtn: "confirm" | "cancel" = "confirm";
  let inputVal = "";
  let dialogHits: Array<{ rect: Rect; onClick: () => void }> = [];
  let overlayRects: Array<{ entry: ExtensionOverlayEntry; innerRect: Rect }> = [];

  function syncDialog(dialog: DialogModalState): void {
    if (dialog.id === dialogId) {
      return;
    }
    dialogId = dialog.id;
    if (dialog.kind === "select") {
      selectIdx = dialog.selectedIndex;
    } else if (dialog.kind === "confirm") {
      confirmBtn = dialog.selectedButton;
    } else {
      inputVal = dialog.value;
    }
  }

  return {
    renderDialog(frame, dialog, accent) {
      syncDialog(dialog);
      dialogHits = [];

      const modalW = Math.max(30, Math.min(64, frame.rect.columns - 6));
      let modalH = 7;
      if (dialog.kind === "select") {
        modalH = Math.min(frame.rect.rows - 4, Math.max(6, dialog.options.length + 4));
      } else if (dialog.kind === "editor") {
        modalH = Math.min(frame.rect.rows - 4, 12);
      } else if (dialog.kind === "confirm") {
        const msgLines = wrap(dialog.message, Math.max(10, modalW - 4));
        modalH = Math.min(frame.rect.rows - 4, msgLines.length + 6);
      }

      const boxRect = center(frame.rect, modalW, modalH);
      drawElevatedShadow(frame, boxRect);
      paint(frame, boxRect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated });
      const inner = drawBox(frame.cells, boxRect, {
        border: "rounded",
        style: frame.styles.style({ fg: accent.primary, bg: MODERN_PALETTE.elevated }),
        title: ` ${truncate(dialog.title, modalW - 6)} `,
        titleStyle: frame.styles.style({
          fg: accent.glow,
          bg: MODERN_PALETTE.elevated,
          bold: true,
        }),
      });

      if (dialog.kind === "select") {
        const maxVis = Math.max(1, inner.rows - 1);
        for (let i = 0; i < Math.min(dialog.options.length, maxVis); i++) {
          const opt = dialog.options[i] ?? "";
          const active = i === selectIdx;
          const rowRect: Rect = { x: inner.x, y: inner.y + i, columns: inner.columns, rows: 1 };
          const bg = active ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.elevated;
          paint(frame, rowRect, { fg: MODERN_PALETTE.ink, bg });
          text(
            frame,
            inner.x + 1,
            inner.y + i,
            `${active ? "› " : "  "}${truncate(opt, Math.max(1, inner.columns - 4))}`,
            { fg: active ? accent.glow : MODERN_PALETTE.secondary, bg, bold: active },
            rowRect,
          );
          dialogHits.push({
            rect: rowRect,
            onClick: () => dialog.resolve(opt),
          });
        }
      } else if (dialog.kind === "confirm") {
        const lines = wrap(dialog.message, Math.max(6, inner.columns - 2));
        for (let i = 0; i < Math.min(lines.length, inner.rows - 2); i++) {
          text(
            frame,
            inner.x + 1,
            inner.y + i,
            lines[i] ?? "",
            { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.elevated },
            inner,
          );
        }
        const btnY = inner.y + inner.rows - 1;
        const okLabel = " Confirm ";
        const cancelLabel = " Cancel ";
        const okX = inner.x + 1;
        const cancelX = okX + widthOf(okLabel) + 2;

        const okRect: Rect = { x: okX, y: btnY, columns: widthOf(okLabel), rows: 1 };
        const cancelRect: Rect = { x: cancelX, y: btnY, columns: widthOf(cancelLabel), rows: 1 };
        text(
          frame,
          okX,
          btnY,
          okLabel,
          {
            fg: confirmBtn === "confirm" ? MODERN_PALETTE.ink : MODERN_PALETTE.secondary,
            bg: confirmBtn === "confirm" ? accent.primary : MODERN_PALETTE.border,
            bold: confirmBtn === "confirm",
          },
          inner,
        );
        text(
          frame,
          cancelX,
          btnY,
          cancelLabel,
          {
            fg: confirmBtn === "cancel" ? MODERN_PALETTE.ink : MODERN_PALETTE.secondary,
            bg: confirmBtn === "cancel" ? MODERN_PALETTE.borderStrong : MODERN_PALETTE.border,
            bold: confirmBtn === "cancel",
          },
          inner,
        );
        dialogHits.push({ rect: okRect, onClick: () => dialog.resolve(true) });
        dialogHits.push({ rect: cancelRect, onClick: () => dialog.resolve(false) });
      } else {
        // input or editor
        const display =
          inputVal.length > 0
            ? inputVal
            : dialog.kind === "input"
              ? (dialog.placeholder ?? "")
              : "";
        const lines = wrap(display || " ", Math.max(4, inner.columns - 2)).slice(
          0,
          Math.max(1, inner.rows - 1),
        );
        for (let i = 0; i < lines.length; i++) {
          text(
            frame,
            inner.x + 1,
            inner.y + i,
            lines[i] ?? "",
            {
              fg: inputVal.length > 0 ? MODERN_PALETTE.ink : MODERN_PALETTE.muted,
              bg: MODERN_PALETTE.elevated,
            },
            inner,
          );
        }
        text(
          frame,
          inner.x + 1,
          inner.y + inner.rows - 1,
          "Enter submit · Esc cancel",
          { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.elevated },
          inner,
        );
      }
    },

    handleDialogKey(key, dialog, actions) {
      syncDialog(dialog);

      if (key.name === "mouse" && key.mouse) {
        if (key.mouse.action === "press" && key.mouse.button === "left") {
          for (const hit of dialogHits) {
            if (rectContains(hit.rect, key.mouse.x, key.mouse.y)) {
              hit.onClick();
              return true;
            }
          }
        }
        return true;
      }

      if (key.name === "escape") {
        actions.resolveDialog(dialog.kind === "confirm" ? false : undefined);
        return true;
      }

      if (dialog.kind === "select") {
        if (key.name === "up" || matchesShortcut(key, "ctrl+p")) {
          selectIdx = (selectIdx - 1 + dialog.options.length) % Math.max(1, dialog.options.length);
          return true;
        }
        if (key.name === "down" || matchesShortcut(key, "ctrl+n")) {
          selectIdx = (selectIdx + 1) % Math.max(1, dialog.options.length);
          return true;
        }
        if (key.name === "enter") {
          actions.resolveDialog(dialog.options[selectIdx]);
          return true;
        }
        return true;
      }

      if (dialog.kind === "confirm") {
        if (key.name === "left" || key.name === "right" || key.name === "tab") {
          confirmBtn = confirmBtn === "confirm" ? "cancel" : "confirm";
          return true;
        }
        if (key.name === "enter") {
          actions.resolveDialog(confirmBtn === "confirm");
          return true;
        }
        return true;
      }

      // input / editor
      if (key.name === "enter") {
        actions.resolveDialog(inputVal);
        return true;
      }
      if (key.name === "backspace") {
        inputVal = inputVal.slice(0, -1);
        return true;
      }
      if (key.name === "char" && !key.ctrl && !key.alt && key.text.length > 0) {
        inputVal += key.text;
        return true;
      }
      return true;
    },

    renderOverlays(frame, overlays, accent) {
      overlayRects = [];
      const visible = overlays.filter((o) => !o.hidden).sort((a, b) => a.focusOrder - b.focusOrder);

      for (const entry of visible) {
        const w = Math.max(
          20,
          Math.min(
            frame.rect.columns - 4,
            entry.bounds?.width ?? Math.floor(frame.rect.columns * 0.72),
          ),
        );
        const lines = (() => {
          try {
            return entry.component.render(Math.max(4, w - 2));
          } catch {
            return [];
          }
        })();
        const h = Math.max(
          5,
          Math.min(frame.rect.rows - 4, entry.bounds?.height ?? Math.max(6, lines.length + 2)),
        );

        const boxRect: Rect =
          entry.bounds !== undefined
            ? {
                x: Math.max(0, Math.min(frame.rect.columns - w, entry.bounds.col)),
                y: Math.max(0, Math.min(frame.rect.rows - h, entry.bounds.row)),
                columns: w,
                rows: h,
              }
            : center(frame.rect, w, h);

        drawElevatedShadow(frame, boxRect);
        paint(frame, boxRect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated });
        const inner = drawBox(frame.cells, boxRect, {
          border: "rounded",
          style: frame.styles.style({ fg: accent.primary, bg: MODERN_PALETTE.elevated }),
        });

        blitAnsiLines(frame, inner, lines, {
          defaultFg: MODERN_PALETTE.ink,
          defaultBg: MODERN_PALETTE.elevated,
          trackCursor: !entry.nonCapturing,
        });

        overlayRects.push({ entry, innerRect: inner });
      }
    },

    handleOverlayKey(key, overlays, actions) {
      const capturing = overlays
        .filter((o) => !o.hidden && !o.nonCapturing)
        .sort((a, b) => b.focusOrder - a.focusOrder);
      const top = capturing[0];
      if (!top) {
        return false;
      }

      if (key.name === "mouse" && key.mouse) {
        const match = overlayRects.find((o) => o.entry.id === top.id);
        if (match) {
          actions.forwardMouseToPi(
            tuiMouseToPiMouse(key.mouse, match.innerRect, {
              shift: key.shift,
              alt: key.alt,
              ctrl: key.ctrl,
            }),
            top.component,
          );
        }
        return true;
      }

      const raw = tuiKeyToRawInput(key);
      if (raw !== null) {
        actions.forwardInputToPi(raw);
      }
      return true;
    },
  };
}

// -----------------------------------------------------------------------------
// 7. Spring Slide-In Toasts with Shrinking Hairline TTL Bar
// -----------------------------------------------------------------------------

export interface ToastStack {
  render(frame: Frame, state: Readonly<AppState>): void;
  handleClick(x: number, y: number, actions: SkinActions): boolean;
  reset(): void;
}

export function createToastStack(): ToastStack {
  const slideSprings = new Map<string, Spring>();
  const toastSeenAt = new Map<string, number>();
  let toastHits: Array<{ rect: Rect; id: string }> = [];

  return {
    render(frame, state) {
      toastHits = [];
      if (state.toasts.length === 0) {
        if (slideSprings.size > 0) {
          slideSprings.clear();
          toastSeenAt.clear();
        }
        return;
      }

      // Prune stale springs
      const activeIds = new Set(state.toasts.map((t) => t.id));
      for (const id of slideSprings.keys()) {
        if (!activeIds.has(id)) {
          slideSprings.delete(id);
          toastSeenAt.delete(id);
        }
      }

      // Active toasts have a shrinking hairline timer -> keep animating while visible
      frame.animate();

      const maxToasts = Math.min(3, state.toasts.length);
      const visible = state.toasts.slice(-maxToasts);
      const toastW = Math.max(20, Math.min(40, frame.rect.columns - 4));
      let curY = 2;

      for (const toast of visible) {
        if (curY + 2 >= frame.rect.rows) {
          break;
        }
        let spring = slideSprings.get(toast.id);
        if (!spring) {
          spring = createSpring(1, { stiffness: 260, damping: 24, precision: 0.01 });
          spring.to(0);
          slideSprings.set(toast.id, spring);
        }
        let seenAt = toastSeenAt.get(toast.id);
        if (seenAt === undefined) {
          seenAt = frame.time;
          toastSeenAt.set(toast.id, seenAt);
        }

        const slideOffset = Math.round(Math.max(0, spring.update(frame)) * (toastW + 2));
        const x = frame.rect.columns - toastW - 1 + slideOffset;
        if (x >= frame.rect.columns) {
          curY += 3;
          continue;
        }

        const toastRect: Rect = {
          x,
          y: curY,
          columns: Math.min(toastW, frame.rect.columns - x),
          rows: 2,
        };
        const accent = toastAccent(toast.level);
        const icon =
          toast.level === "success"
            ? "✓"
            : toast.level === "error"
              ? "✕"
              : toast.level === "warning"
                ? "▲"
                : "ℹ";

        paint(frame, toastRect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated });
        text(
          frame,
          x,
          curY,
          "▎",
          { fg: accent, bg: MODERN_PALETTE.elevated, bold: true },
          toastRect,
        );
        const msgStart = text(
          frame,
          x + 2,
          curY,
          `${icon} `,
          { fg: accent, bg: MODERN_PALETTE.elevated, bold: true },
          toastRect,
        );
        text(
          frame,
          msgStart,
          curY,
          truncate(toast.message, Math.max(1, toastRect.columns - 5)),
          { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.elevated },
          toastRect,
        );

        // Shrinking hairline TTL bar on row 2
        const elapsed = Math.max(0, frame.time - seenAt);
        const remaining = Math.max(0, Math.min(1, 1 - elapsed / Math.max(250, toast.ttlMs)));
        drawMeter(
          frame,
          { x: x + 1, y: curY + 1, columns: Math.max(1, toastRect.columns - 2), rows: 1 },
          remaining,
          {
            style: { fg: accent, bg: MODERN_PALETTE.elevated },
            track: { fg: MODERN_PALETTE.border, bg: MODERN_PALETTE.elevated },
          },
        );

        toastHits.push({ rect: toastRect, id: toast.id });
        curY += 3;
      }
    },

    handleClick(x, y, actions) {
      for (const hit of toastHits) {
        if (rectContains(hit.rect, x, y)) {
          actions.dismissToast(hit.id);
          return true;
        }
      }
      return false;
    },

    reset() {
      slideSprings.clear();
      toastSeenAt.clear();
      toastHits = [];
    },
  };
}

// Re-export inset for convenience
export { inset };
