import { readdirSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import {
  type Canvas,
  type Color,
  center,
  createCanvas,
  createMarkdown,
  defaultTheme,
  drawCanvas,
  drawLines,
  drawMeter,
  type Frame,
  type Line,
  paint,
  type Rect,
  setCell,
  type Theme,
  text,
  truncate,
  wrap,
} from "tui";
import { blitAnsiLines } from "../../bridge/ansi-blit.ts";
import { createPeakHold, type PeakHold } from "../../state/motion.ts";
import type {
  AppState,
  DialogModalState,
  ExtensionWidgetEntry,
  ToolCallState,
  TranscriptItem,
} from "../../state/types.ts";
import { drawBevelBox, drawDropShadow, drawTitlebar, drawWin95Button } from "./chrome.ts";
import { clamp, WIN95 } from "./palette.ts";

/** Interactive hitboxes inside the PI.EXE window. */
export interface PiExeHits {
  menuItems: Array<{ id: string; rect: Rect }>;
  transcriptRect: Rect;
  composerRect: Rect;
  sendButton: Rect | null;
}

/** Interactive hitboxes inside Voice.exe. */
export interface VoiceExeHits {
  recButton: Rect | null;
  muteButton: Rect | null;
  stopButton: Rect | null;
}

/** Interactive hitboxes inside a Win95 dialog modal. */
export interface DialogModalHits {
  modalRect: Rect;
  confirmButton: Rect | null;
  cancelButton: Rect | null;
  optionRows: Array<{ index: number; rect: Rect }>;
}

/** Interactive hitboxes for bridged Pi overlays (for forwarding mouse events). */
export interface OverlayHit {
  id: string;
  contentRect: Rect;
}

const PI_MENU_LABELS = ["File", "Edit", "View", "Tools", "Skin", "Help"] as const;

const WIN95_MARKDOWN_THEME: Theme = {
  ...defaultTheme,
  border: { fg: WIN95.shadow, bg: WIN95.windowBg },
  primary: { fg: WIN95.userHeading, bg: WIN95.windowBg, bold: true },
  heading: { fg: WIN95.userHeading, bg: WIN95.windowBg, bold: true },
  muted: { fg: WIN95.textMuted, bg: WIN95.windowBg },
  code: { fg: "#000080", bg: WIN95.codeBg },
  link: { fg: "#0000ee", bg: WIN95.windowBg, underline: true },
};

function renderWidgetLines(widget: ExtensionWidgetEntry, width: number): readonly string[] {
  if (widget.lines) {
    return widget.lines;
  }
  if (widget.component) {
    try {
      return widget.component.render(Math.max(4, width));
    } catch {
      return [];
    }
  }
  return [];
}

function buildTranscriptLines(
  frame: Frame,
  items: readonly TranscriptItem[],
  width: number,
  toolsExpanded: boolean,
): Line[] {
  const win95Styles = Object.create(frame.styles) as Frame["styles"];
  win95Styles.style = (input) =>
    frame.styles.style({
      ...input,
      fg: input.fg ?? WIN95.windowText,
      bg: input.bg ?? WIN95.windowBg,
    });
  const md = createMarkdown(win95Styles, WIN95_MARKDOWN_THEME);
  const lines: Line[] = [];

  const plain = frame.styles.style({ fg: WIN95.windowText, bg: WIN95.windowBg });
  const muted = frame.styles.style({ fg: WIN95.textMuted, bg: WIN95.windowBg });
  const userHdr = frame.styles.style({ fg: WIN95.userHeading, bg: WIN95.windowBg, bold: true });
  const assistantHdr = frame.styles.style({ fg: "#006600", bg: WIN95.windowBg, bold: true });
  const toolHdr = frame.styles.style({ fg: WIN95.text, bg: WIN95.toolHeaderBg, bold: true });
  const toolErr = frame.styles.style({ fg: WIN95.errorRed, bg: WIN95.toolHeaderBg, bold: true });
  const diffAdd = frame.styles.style({ fg: WIN95.diffAdd, bg: WIN95.toolHeaderBg, bold: true });
  const diffRem = frame.styles.style({ fg: WIN95.diffRemove, bg: WIN95.toolHeaderBg, bold: true });
  const sysErr = frame.styles.style({ fg: WIN95.errorRed, bg: WIN95.windowBg, bold: true });
  const sysWarn = frame.styles.style({ fg: WIN95.warningAmber, bg: WIN95.windowBg, bold: true });

  const innerW = Math.max(12, width - 2);

  if (items.length === 0) {
    lines.push([{ text: "Microsoft Pi 95 [Version 1.0.1995]", style: userHdr }]);
    lines.push([
      {
        text: "Type a prompt below, click Start, or drag windows across the desktop.",
        style: muted,
      },
    ]);
    return lines;
  }

  for (const item of items) {
    switch (item.kind) {
      case "user": {
        lines.push([{ text: "You:", style: userHdr }]);
        for (const row of wrap(item.text, innerW)) {
          lines.push([{ text: `  ${row}`, style: plain }]);
        }
        lines.push([]);
        break;
      }

      case "assistant": {
        const modelTag = item.model ? ` (${item.model})` : "";
        const streamTag = item.streaming ? " [streaming...]" : "";
        lines.push([{ text: `Pi${modelTag}${streamTag}:`, style: assistantHdr }]);

        if (item.thinking.length > 0) {
          if (item.thinkingExpanded) {
            for (const row of wrap(item.thinking, innerW - 2)) {
              lines.push([{ text: `  │ ${row}`, style: muted }]);
            }
          } else {
            lines.push([{ text: "  [Thinking collapsed]", style: muted }]);
          }
        }

        if (item.text.length > 0) {
          const mdLines = md.lines(item.text, innerW);
          for (const ml of mdLines) {
            lines.push(ml.map((span) => (span.style === 0 ? { ...span, style: plain } : span)));
          }
        }
        lines.push([]);
        break;
      }

      case "tool": {
        const t = item.tool;
        const badge = t.status === "running" ? "⏳" : t.isError ? "✖" : "✔";
        const headerStyle = t.isError ? toolErr : toolHdr;
        const headerSpans: Line = [
          {
            text: ` ${badge} ${t.name}${t.argsSummary ? ` ${truncate(t.argsSummary, Math.max(8, innerW - 22))}` : ""} `,
            style: headerStyle,
          },
        ];
        if (t.diff) {
          headerSpans.push({ text: `+${t.diff.added} `, style: diffAdd });
          headerSpans.push({ text: `-${t.diff.removed} `, style: diffRem });
        }
        lines.push(headerSpans);

        const body = t.output || t.partialOutput;
        if (body.length > 0 && (toolsExpanded || t.expanded)) {
          const preview = body.split("\n").slice(0, 6);
          for (const p of preview) {
            lines.push([{ text: `  ${truncate(p, innerW - 2)}`, style: muted }]);
          }
        }
        lines.push([]);
        break;
      }

      case "system": {
        const st = item.level === "error" ? sysErr : item.level === "warning" ? sysWarn : muted;
        for (const row of wrap(`[${item.level.toUpperCase()}] ${item.text}`, innerW)) {
          lines.push([{ text: row, style: st }]);
        }
        lines.push([]);
        break;
      }

      case "compaction": {
        lines.push([
          {
            text: `▤ Disk Defragmenter: ${truncate(item.summary, innerW - 22)}`,
            style: userHdr,
          },
        ]);
        lines.push([]);
        break;
      }
    }
  }

  return lines;
}

/**
 * Render the interior of `PI.EXE`: menu bar, scrollable white-paper transcript,
 * bridged extension widgets, sunken composer box + `[Send]` button, and status bar.
 */
export function renderPiExeContent(
  frame: Frame,
  contentRect: Rect,
  state: Readonly<AppState>,
  scrollOffsetFromBottom: number,
  focused: boolean,
): PiExeHits {
  const menuItems: Array<{ id: string; rect: Rect }> = [];
  const emptyRect: Rect = { x: contentRect.x, y: contentRect.y, columns: 0, rows: 0 };

  if (contentRect.columns < 12 || contentRect.rows < 6) {
    return { menuItems, transcriptRect: emptyRect, composerRect: emptyRect, sendButton: null };
  }

  // 1. Menu Bar (row 0)
  const menuY = contentRect.y;
  paint(
    frame,
    { x: contentRect.x, y: menuY, columns: contentRect.columns, rows: 1 },
    { fg: WIN95.text, bg: WIN95.face },
  );
  let mx = contentRect.x + 1;
  for (const label of PI_MENU_LABELS) {
    const w = label.length + 2;
    if (mx + w > contentRect.x + contentRect.columns) {
      break;
    }
    text(frame, mx + 1, menuY, label, { fg: WIN95.text, bg: WIN95.face });
    menuItems.push({
      id: label.toLowerCase(),
      rect: { x: mx, y: menuY, columns: w, rows: 1 },
    });
    mx += w;
  }

  // 2. Status Bar (bottom row)
  const statusY = contentRect.y + contentRect.rows - 1;
  paint(
    frame,
    { x: contentRect.x, y: statusY, columns: contentRect.columns, rows: 1 },
    { fg: WIN95.text, bg: WIN95.faceDark },
  );
  const model = state.modelId ?? "pi";
  const branch = state.gitBranch ? ` ⎇ ${state.gitBranch}` : "";
  const tps = state.metrics.tokensPerSec > 0 ? ` ${state.metrics.tokensPerSec.toFixed(1)}t/s` : "";
  const ctx = ` ctx:${Math.round(state.metrics.contextPercent)}%`;
  const statusLine = truncate(
    ` ${model}${branch} │ ${state.phase}${tps}${ctx}`,
    contentRect.columns,
  );
  text(frame, contentRect.x, statusY, statusLine, { fg: WIN95.text, bg: WIN95.faceDark });

  // 3. Composer area (3 rows above status bar)
  const composerH = 3;
  const composerY = Math.max(menuY + 2, statusY - composerH);
  const sendBtnW = 9;
  const inputW = Math.max(8, contentRect.columns - sendBtnW - 2);
  const composerRect: Rect = {
    x: contentRect.x + 1,
    y: composerY,
    columns: inputW,
    rows: composerH,
  };

  drawBevelBox(frame, composerRect, {
    sunken: true,
    fillBg: WIN95.windowBg,
    fillFg: WIN95.windowText,
  });

  const innerInput: Rect = {
    x: composerRect.x + 1,
    y: composerRect.y + 1,
    columns: Math.max(1, composerRect.columns - 2),
    rows: 1,
  };

  if (state.customEditor) {
    try {
      const editorLines = state.customEditor.render(innerInput.columns);
      blitAnsiLines(frame, innerInput, editorLines, {
        defaultFg: WIN95.windowText,
        defaultBg: WIN95.windowBg,
        fillBackground: true,
        trackCursor: focused,
      });
    } catch {
      // Fallback to native editorText below
    }
  } else {
    const val = state.editorText.replace(/\n/g, "↵");
    const cursorPos = clamp(state.editorCursor, 0, val.length);
    const maxChars = Math.max(1, innerInput.columns - 1);
    const scrollStart = Math.max(0, cursorPos - maxChars);
    const visibleText = val.slice(scrollStart, scrollStart + maxChars);
    if (visibleText.length > 0) {
      text(frame, innerInput.x, innerInput.y, visibleText, {
        fg: WIN95.windowText,
        bg: WIN95.windowBg,
      });
    } else {
      text(frame, innerInput.x, innerInput.y, truncate("Ask Pi anything...", innerInput.columns), {
        fg: WIN95.textMuted,
        bg: WIN95.windowBg,
      });
    }
    if (focused && !state.dialog && state.overlays.length === 0 && !state.palette.open) {
      frame.cursor = {
        x: Math.min(
          innerInput.x + innerInput.columns - 1,
          innerInput.x + (cursorPos - scrollStart),
        ),
        y: innerInput.y,
      };
    }
  }

  const isBusy =
    state.phase === "thinking" || state.phase === "streaming" || state.phase === "tool";
  const sendButton: Rect = {
    x: composerRect.x + composerRect.columns + 1,
    y: composerY,
    columns: Math.max(
      6,
      contentRect.x + contentRect.columns - (composerRect.x + composerRect.columns + 1),
    ),
    rows: composerH,
  };
  drawWin95Button(frame, sendButton, isBusy ? "Stop" : "Send", {
    focused: focused && !isBusy,
    danger: isBusy,
  });

  // 4. Bridged Pi extension widgets (aboveEditor)
  const aboveWidgets = state.widgets.filter((w) => w.placement === "aboveEditor");
  const widgetLines: string[] = [];
  for (const w of aboveWidgets) {
    widgetLines.push(...renderWidgetLines(w, contentRect.columns - 2));
  }
  const widgetH = Math.min(4, widgetLines.length);
  const transcriptBottom = composerY - widgetH;

  if (widgetH > 0 && transcriptBottom >= menuY + 1) {
    const wRect: Rect = {
      x: contentRect.x + 1,
      y: transcriptBottom,
      columns: Math.max(4, contentRect.columns - 2),
      rows: widgetH,
    };
    blitAnsiLines(frame, wRect, widgetLines.slice(0, widgetH), {
      defaultFg: WIN95.text,
      defaultBg: WIN95.face,
      fillBackground: true,
      trackCursor: false,
    });
  }

  // 5. Scrollable crisp white-paper transcript
  const transcriptH = Math.max(1, transcriptBottom - (menuY + 1));
  const transcriptRect: Rect = {
    x: contentRect.x + 1,
    y: menuY + 1,
    columns: Math.max(4, contentRect.columns - 2),
    rows: transcriptH,
  };
  drawBevelBox(frame, transcriptRect, {
    sunken: true,
    fillBg: WIN95.windowBg,
    fillFg: WIN95.windowText,
  });

  const paperRect: Rect = {
    x: transcriptRect.x + 1,
    y: transcriptRect.y + 1,
    columns: Math.max(1, transcriptRect.columns - 2),
    rows: Math.max(1, transcriptRect.rows - 2),
  };

  if (paperRect.rows > 0 && paperRect.columns > 0) {
    const allLines = buildTranscriptLines(
      frame,
      state.transcript,
      paperRect.columns,
      state.toolsExpanded,
    );
    const maxScroll = Math.max(0, allLines.length - paperRect.rows);
    const clampedFromBottom = clamp(scrollOffsetFromBottom, 0, maxScroll);
    const startLine = Math.max(0, maxScroll - clampedFromBottom);
    drawLines(frame, paperRect, allLines, startLine);
  }

  return { menuItems, transcriptRect, composerRect, sendButton };
}

/**
 * Stateful `Voice.exe` Winamp / Win95 Sound Recorder companion window renderer.
 */
export class VoiceExeApp {
  private oscCanvas: Canvas = createCanvas("braille");
  private lastW = 0;
  private lastH = 0;
  private inPeak: PeakHold = createPeakHold({ holdMs: 420, decayPerSec: 0.85 });
  private outPeak: PeakHold = createPeakHold({ holdMs: 420, decayPerSec: 0.85 });

  render(frame: Frame, rect: Rect, state: Readonly<AppState>): VoiceExeHits {
    const empty: VoiceExeHits = { recButton: null, muteButton: null, stopButton: null };
    if (rect.columns < 20 || rect.rows < 8) {
      return empty;
    }

    paint(frame, rect, { fg: WIN95.text, bg: WIN95.face });

    const dtMs = Math.max(16, frame.delta || 16);
    const inMeter = this.inPeak.update(state.live.inputLevel, dtMs);
    const outMeter = this.outPeak.update(state.live.outputLevel, dtMs);

    // Header status row
    const phaseLabel = state.live.active
      ? `LIVE: ${state.live.phase.toUpperCase()}${state.live.muted ? " (MUTED)" : ""}`
      : "STANDBY - Click [● REC] or /live";
    text(frame, rect.x + 1, rect.y, truncate(phaseLabel, rect.columns - 2), {
      fg: state.live.active ? WIN95.userHeading : WIN95.textMuted,
      bg: WIN95.face,
      bold: true,
    });

    // Black CRT braille oscilloscope
    const oscRows = Math.max(3, Math.min(5, rect.rows - 7));
    const oscRect: Rect = {
      x: rect.x + 1,
      y: rect.y + 1,
      columns: rect.columns - 2,
      rows: oscRows,
    };
    paint(frame, oscRect, { fg: WIN95.crtGreen, bg: WIN95.crtBg });

    if (this.lastW !== oscRect.columns || this.lastH !== oscRect.rows) {
      this.oscCanvas.resize(oscRect.columns, oscRect.rows);
      this.lastW = oscRect.columns;
      this.lastH = oscRect.rows;
    } else {
      this.oscCanvas.clear();
    }

    const w = this.oscCanvas.width;
    const h = this.oscCanvas.height;
    const midY = Math.floor(h / 2);

    // Subtle horizontal baseline
    for (let x = 0; x < w; x += 2) {
      this.oscCanvas.set(x, midY, 0x0f380f);
    }

    const inHist = state.live.historyInput;
    const outHist = state.live.historyOutput;
    const plotSeries = (series: readonly number[], color: number, phaseShift: number) => {
      let prevX = 0;
      let prevY = midY;
      for (let px = 0; px < w; px++) {
        let val = 0;
        if (series.length > 0) {
          const idx = Math.min(
            series.length - 1,
            Math.floor((px / Math.max(1, w - 1)) * series.length),
          );
          val = series[idx] ?? 0;
        } else if (state.live.active) {
          val = Math.sin(px * 0.25 + frame.time * 0.01 + phaseShift) * 0.2;
        }
        const wave = Math.sin(px * 0.45 + phaseShift) * clamp(val, 0, 1);
        const py = clamp(Math.round(midY - wave * (midY - 1)), 0, h - 1);
        if (px > 0) {
          this.oscCanvas.line(prevX, prevY, px, py, color);
        } else {
          this.oscCanvas.set(px, py, color);
        }
        prevX = px;
        prevY = py;
      }
    };

    plotSeries(inHist, 0x00ff41, 0);
    plotSeries(outHist, 0x00e5cc, 1.4);
    drawCanvas(frame, oscRect, this.oscCanvas);

    // Dual segmented LED VU meters (green -> yellow -> red) with peak-hold marker
    const vuStartY = oscRect.y + oscRect.rows;
    this.drawVuBar(
      frame,
      rect.x + 1,
      vuStartY,
      rect.columns - 2,
      "IN ",
      inMeter.level,
      inMeter.peak,
    );
    this.drawVuBar(
      frame,
      rect.x + 1,
      vuStartY + 1,
      rect.columns - 2,
      "OUT",
      outMeter.level,
      outMeter.peak,
    );

    // Transport buttons: [● REC] [⏸ MUTE] [■ STOP]
    const btnY = vuStartY + 2;
    const recButton: Rect = { x: rect.x + 1, y: btnY, columns: 9, rows: 1 };
    const muteButton: Rect = { x: rect.x + 11, y: btnY, columns: 10, rows: 1 };
    const stopButton: Rect = { x: rect.x + 22, y: btnY, columns: 9, rows: 1 };

    drawWin95Button(frame, recButton, "● REC", {
      pressed: state.live.active && !state.live.muted,
      danger: state.live.active,
    });
    drawWin95Button(frame, muteButton, "⏸ MUTE", {
      pressed: state.live.muted,
    });
    drawWin95Button(frame, stopButton, "■ STOP", {
      pressed: !state.live.active,
    });

    // Scrolling live transcript tape at bottom
    const tapeY = btnY + 1;
    const tapeRows = rect.y + rect.rows - tapeY;
    if (tapeRows >= 1) {
      const tapeRect: Rect = {
        x: rect.x + 1,
        y: tapeY,
        columns: rect.columns - 2,
        rows: tapeRows,
      };
      paint(frame, tapeRect, { fg: WIN95.crtGreen, bg: WIN95.crtBg });
      const recent = state.live.transcripts.slice(-tapeRows);
      if (recent.length === 0) {
        text(
          frame,
          tapeRect.x + 1,
          tapeRect.y,
          truncate("Transcript tape ready...", tapeRect.columns - 2),
          { fg: WIN95.crtGrid, bg: WIN95.crtBg },
        );
      } else {
        for (let i = 0; i < recent.length; i++) {
          const entry = recent[i];
          if (!entry) {
            continue;
          }
          const prefix =
            entry.role === "user" ? "YOU> " : entry.role === "assistant" ? "PI>  " : "SYS> ";
          text(
            frame,
            tapeRect.x + 1,
            tapeRect.y + i,
            truncate(`${prefix}${entry.text}`, tapeRect.columns - 2),
            {
              fg: entry.role === "user" ? WIN95.crtYellow : WIN95.crtGreen,
              bg: WIN95.crtBg,
            },
          );
        }
      }
    }

    if (state.live.active) {
      frame.animate();
    }

    return { recButton, muteButton, stopButton };
  }

  private drawVuBar(
    frame: Frame,
    x: number,
    y: number,
    width: number,
    label: string,
    level: number,
    peak: number,
  ): void {
    text(frame, x, y, label, { fg: WIN95.text, bg: WIN95.face, bold: true });
    const barX = x + 4;
    const barW = Math.max(6, width - 4);
    const filled = Math.round(clamp(level, 0, 1) * barW);
    const peakCol = Math.min(barW - 1, Math.round(clamp(peak, 0, 1) * barW));

    for (let i = 0; i < barW; i++) {
      const ratio = i / Math.max(1, barW - 1);
      const segColor = ratio > 0.8 ? WIN95.crtRed : ratio > 0.55 ? WIN95.crtYellow : WIN95.crtGreen;
      const isLit = i < filled;
      const isPeak = peak > 0.05 && i === peakCol;
      const style = frame.styles.style({
        fg: isLit || isPeak ? segColor : WIN95.crtGrid,
        bg: WIN95.crtBg,
      });
      setCell(frame.cells, barX + i, y, isPeak ? 0x2503 : isLit ? 0x2588 : 0x2591, style);
    }
  }
}

/**
 * Stateful `TaskMgr.exe` Performance & Active Tools window renderer.
 */
export class TaskMgrApp {
  private graphCanvas: Canvas = createCanvas("braille");
  private lastW = 0;
  private lastH = 0;

  render(frame: Frame, rect: Rect, state: Readonly<AppState>): void {
    if (rect.columns < 20 || rect.rows < 8) {
      return;
    }

    paint(frame, rect, { fg: WIN95.text, bg: WIN95.face });

    text(
      frame,
      rect.x + 1,
      rect.y,
      truncate(
        `Token Velocity: ${state.metrics.tokensPerSec.toFixed(1)} tok/s  Turns: ${state.metrics.turnCount}`,
        rect.columns - 2,
      ),
      { fg: WIN95.userHeading, bg: WIN95.face, bold: true },
    );

    // Classic black-with-dark-green-grid braille CPU-style history graph
    const graphH = Math.max(4, Math.min(6, rect.rows - 7));
    const graphRect: Rect = {
      x: rect.x + 1,
      y: rect.y + 1,
      columns: rect.columns - 2,
      rows: graphH,
    };
    paint(frame, graphRect, { fg: WIN95.crtGreen, bg: WIN95.crtBg });

    if (this.lastW !== graphRect.columns || this.lastH !== graphRect.rows) {
      this.graphCanvas.resize(graphRect.columns, graphRect.rows);
      this.lastW = graphRect.columns;
      this.lastH = graphRect.rows;
    } else {
      this.graphCanvas.clear();
    }

    const gw = this.graphCanvas.width;
    const gh = this.graphCanvas.height;

    // Dark green TaskMgr grid
    for (let gx = 0; gx < gw; gx += 6) {
      for (let gy = 0; gy < gh; gy += 2) {
        this.graphCanvas.set(gx, gy, 0x0f380f);
      }
    }
    for (let gy = 0; gy < gh; gy += 4) {
      for (let gx = 0; gx < gw; gx += 2) {
        this.graphCanvas.set(gx, gy, 0x0f380f);
      }
    }

    // Plot metrics.velocityHistory
    const hist = state.metrics.velocityHistory;
    const maxVal = Math.max(20, ...hist);
    if (hist.length > 0) {
      let prevX = 0;
      let prevY = gh - 1;
      for (let px = 0; px < gw; px++) {
        const idx = Math.min(hist.length - 1, Math.floor((px / Math.max(1, gw - 1)) * hist.length));
        const val = hist[idx] ?? 0;
        const py = clamp(gh - 1 - Math.round((val / maxVal) * (gh - 2)), 0, gh - 1);
        if (px > 0) {
          this.graphCanvas.line(prevX, prevY, px, py, 0x00ff41);
        } else {
          this.graphCanvas.set(px, py, 0x00ff41);
        }
        prevX = px;
        prevY = py;
      }
    }
    drawCanvas(frame, graphRect, this.graphCanvas);

    // Context usage meter + stats
    const meterY = graphRect.y + graphRect.rows + 1;
    const pct = clamp(state.metrics.contextPercent / 100, 0, 1);
    text(
      frame,
      rect.x + 1,
      meterY,
      `Context: ${Math.round(state.metrics.contextPercent)}% ($${state.metrics.cost.toFixed(4)})`,
      { fg: WIN95.text, bg: WIN95.face },
    );
    drawMeter(frame, { x: rect.x + 1, y: meterY + 1, columns: rect.columns - 2, rows: 1 }, pct, {
      style: { fg: pct > 0.85 ? WIN95.errorRed : WIN95.titleActiveStart, bg: WIN95.windowBg },
      track: { fg: WIN95.shadow, bg: WIN95.windowBg },
    });

    // Active tools list
    const listY = meterY + 3;
    const listRows = rect.y + rect.rows - listY;
    if (listRows >= 1) {
      text(
        frame,
        rect.x + 1,
        listY,
        truncate(`Active Processes (${state.activeTools.length}):`, rect.columns - 2),
        { fg: WIN95.text, bg: WIN95.face, bold: true },
      );
      if (listRows >= 2) {
        if (state.activeTools.length === 0) {
          text(frame, rect.x + 2, listY + 1, "System Idle Process (99%)", {
            fg: WIN95.textMuted,
            bg: WIN95.face,
          });
        } else {
          const maxItems = listRows - 1;
          for (let i = 0; i < Math.min(maxItems, state.activeTools.length); i++) {
            const tool = state.activeTools[i];
            if (!tool) {
              continue;
            }
            const elapsed = ((Date.now() - tool.startedAt) / 1000).toFixed(1);
            const rowStr = truncate(
              `⚙ ${tool.name} ${tool.argsSummary} (${elapsed}s)`,
              rect.columns - 3,
            );
            text(frame, rect.x + 2, listY + 1 + i, rowStr, {
              fg: WIN95.userHeading,
              bg: WIN95.face,
            });
          }
        }
      }
    }
  }
}

/** Interactive hitboxes inside `Explorer.exe`. */
export interface ExplorerExeHits {
  upButton: Rect | null;
  listRect: Rect;
  rows: Array<{ index: number; rect: Rect }>;
}

interface ExplorerEntry {
  name: string;
  fullPath: string;
  isDirectory: boolean;
  isParent?: boolean;
}

const EXPLORER_SKIP_NAMES = new Set([".git", "node_modules", ".DS_Store"]);

/**
 * Stateful `Explorer.exe` file browser rooted at the session's current working directory.
 * Clicking folders navigates inside; clicking a file inserts `@path` into `PI.EXE`.
 */
export class ExplorerExeApp {
  private rootDir = "";
  private currentDir = "";
  private entries: ExplorerEntry[] = [];
  private selectedIndex = 0;
  private scrollOffset = 0;

  syncRoot(cwd: string): void {
    if (!cwd) {
      return;
    }
    if (this.rootDir !== cwd) {
      this.rootDir = cwd;
      this.openDirectory(cwd);
    }
  }

  getCurrentDir(): string {
    return this.currentDir || this.rootDir;
  }

  getTitle(): string {
    const dir = this.getCurrentDir();
    const label = basename(dir) || dir || "Explorer";
    return `${label} - Explorer`;
  }

  openDirectory(dirPath: string): void {
    this.currentDir = dirPath;
    this.selectedIndex = 0;
    this.scrollOffset = 0;
    this.entries = [];

    const parent = dirname(dirPath);
    if (parent && parent !== dirPath) {
      this.entries.push({
        name: "..",
        fullPath: parent,
        isDirectory: true,
        isParent: true,
      });
    }

    try {
      const dirents = readdirSync(dirPath, { withFileTypes: true });
      const dirs: ExplorerEntry[] = [];
      const files: ExplorerEntry[] = [];
      for (const entry of dirents) {
        if (EXPLORER_SKIP_NAMES.has(entry.name)) {
          continue;
        }
        const fullPath = join(dirPath, entry.name);
        if (entry.isDirectory()) {
          dirs.push({ name: entry.name, fullPath, isDirectory: true });
        } else {
          files.push({ name: entry.name, fullPath, isDirectory: false });
        }
      }
      dirs.sort((a, b) => a.name.localeCompare(b.name));
      files.sort((a, b) => a.name.localeCompare(b.name));
      this.entries.push(...dirs, ...files);
    } catch {
      // Unreadable directory — leave parent entry only
    }
  }

  goUp(): boolean {
    const dir = this.getCurrentDir();
    const parent = dirname(dir);
    if (!parent || parent === dir) {
      return false;
    }
    this.openDirectory(parent);
    return true;
  }

  moveSelection(delta: number): void {
    if (this.entries.length === 0) {
      return;
    }
    this.selectedIndex = clamp(this.selectedIndex + delta, 0, this.entries.length - 1);
  }

  scrollBy(delta: number): void {
    if (this.entries.length === 0) {
      return;
    }
    this.scrollOffset = clamp(this.scrollOffset + delta, 0, Math.max(0, this.entries.length - 1));
  }

  activateIndex(
    index: number,
  ): { kind: "navigated" } | { kind: "insertFile"; mention: string } | null {
    const entry = this.entries[index];
    if (!entry) {
      return null;
    }
    this.selectedIndex = index;
    if (entry.isDirectory) {
      this.openDirectory(entry.fullPath);
      return { kind: "navigated" };
    }
    const base = this.rootDir || this.currentDir;
    const rel = base ? relative(base, entry.fullPath) : entry.fullPath;
    const displayPath = rel && !rel.startsWith("..") ? rel : entry.fullPath;
    return { kind: "insertFile", mention: `@${displayPath}` };
  }

  activateSelected(): { kind: "navigated" } | { kind: "insertFile"; mention: string } | null {
    return this.activateIndex(this.selectedIndex);
  }

  render(frame: Frame, rect: Rect, state: Readonly<AppState>): ExplorerExeHits {
    this.syncRoot(state.cwd);
    const empty: ExplorerExeHits = { upButton: null, listRect: rect, rows: [] };
    if (rect.columns < 18 || rect.rows < 6) {
      return empty;
    }

    paint(frame, rect, { fg: WIN95.text, bg: WIN95.face });

    // 1. Address bar + [↑ Up] button
    const upWidth = 6;
    const upButton: Rect = {
      x: rect.x + rect.columns - upWidth - 1,
      y: rect.y,
      columns: upWidth,
      rows: 1,
    };
    drawWin95Button(frame, upButton, "↑ Up");

    const addrW = Math.max(6, upButton.x - rect.x - 2);
    const addrRect: Rect = { x: rect.x + 1, y: rect.y, columns: addrW, rows: 1 };
    paint(frame, addrRect, { fg: WIN95.windowText, bg: WIN95.windowBg });
    text(
      frame,
      addrRect.x + 1,
      addrRect.y,
      truncate(this.getCurrentDir(), Math.max(1, addrRect.columns - 2)),
      { fg: WIN95.windowText, bg: WIN95.windowBg },
      addrRect,
    );

    // 2. Sunken white file listing
    const listRect: Rect = {
      x: rect.x + 1,
      y: rect.y + 1,
      columns: Math.max(4, rect.columns - 2),
      rows: Math.max(3, rect.rows - 2),
    };
    drawBevelBox(frame, listRect, {
      sunken: true,
      fillBg: WIN95.windowBg,
      fillFg: WIN95.windowText,
    });

    const innerRows = Math.max(1, listRect.rows - 2);
    const innerCols = Math.max(1, listRect.columns - 2);

    if (this.selectedIndex < this.scrollOffset) {
      this.scrollOffset = this.selectedIndex;
    } else if (this.selectedIndex >= this.scrollOffset + innerRows) {
      this.scrollOffset = this.selectedIndex - innerRows + 1;
    }
    this.scrollOffset = clamp(this.scrollOffset, 0, Math.max(0, this.entries.length - innerRows));

    const rows: Array<{ index: number; rect: Rect }> = [];
    for (let i = 0; i < innerRows; i++) {
      const idx = this.scrollOffset + i;
      const entry = this.entries[idx];
      if (!entry) {
        break;
      }
      const rowRect: Rect = {
        x: listRect.x + 1,
        y: listRect.y + 1 + i,
        columns: innerCols,
        rows: 1,
      };
      const selected = idx === this.selectedIndex;
      const fg = selected
        ? WIN95.selectionFg
        : entry.isDirectory
          ? WIN95.userHeading
          : WIN95.windowText;
      const bg = selected ? WIN95.selectionBg : WIN95.windowBg;
      paint(frame, rowRect, { fg, bg });

      const icon = entry.isParent ? "↖" : entry.isDirectory ? "▸" : "·";
      const suffix = entry.isDirectory && !entry.isParent ? "/" : "";
      text(
        frame,
        rowRect.x + 1,
        rowRect.y,
        truncate(`${icon} ${entry.name}${suffix}`, Math.max(1, innerCols - 2)),
        { fg, bg, bold: selected || entry.isDirectory },
        rowRect,
      );
      rows.push({ index: idx, rect: rowRect });
    }

    // 3. Bottom status bar
    const statusY = rect.y + rect.rows - 1;
    paint(
      frame,
      { x: rect.x, y: statusY, columns: rect.columns, rows: 1 },
      { fg: WIN95.text, bg: WIN95.faceDark },
    );
    const count = this.entries.filter((e) => !e.isParent).length;
    text(
      frame,
      rect.x + 1,
      statusY,
      truncate(`${count} items · Click file to insert @path`, Math.max(1, rect.columns - 2)),
      { fg: WIN95.text, bg: WIN95.faceDark },
    );

    return { upButton, listRect, rows };
  }
}

/**
 * Flying Files progress overlay when any active tool has been running > 1.5s.
 */
export function renderFlyingFilesOverlay(
  frame: Frame,
  desktop: Rect,
  longTool: ToolCallState,
): void {
  const w = Math.min(42, Math.max(28, desktop.columns - 8));
  const h = 9;
  const rect = center(desktop, w, h);

  drawDropShadow(frame, rect, desktop);
  drawBevelBox(frame, rect, { sunken: false, fillBg: WIN95.face, fillFg: WIN95.text });
  drawTitlebar(
    frame,
    { x: rect.x + 1, y: rect.y + 1, columns: rect.columns - 2, rows: 1 },
    `Running ${longTool.name}...`,
    { active: true, icon: "📁", minimizable: false, maximizable: false, closable: false },
  );

  // Source & destination golden folders + arcing paper sheets
  const animY = rect.y + 3;
  const leftFolderX = rect.x + 3;
  const rightFolderX = rect.x + rect.columns - 7;
  text(frame, leftFolderX, animY + 1, "▄▄▄", { fg: "#ffd43b", bg: WIN95.face });
  text(frame, leftFolderX, animY + 2, "███", { fg: "#e6b800", bg: WIN95.face });
  text(frame, rightFolderX, animY + 1, "▄▄▄", { fg: "#ffd43b", bg: WIN95.face });
  text(frame, rightFolderX, animY + 2, "███", { fg: "#e6b800", bg: WIN95.face });

  const span = Math.max(4, rightFolderX - leftFolderX - 4);
  for (let sheet = 0; sheet < 2; sheet++) {
    const phase = (frame.time / 900 + sheet * 0.5) % 1;
    const sx = Math.round(leftFolderX + 3 + phase * span);
    const arcY = animY + (phase > 0.2 && phase < 0.8 ? 0 : 1);
    text(frame, sx, arcY, "📄", { fg: WIN95.light, bg: WIN95.face });
  }

  const elapsedSec = Math.max(0, (Date.now() - longTool.startedAt) / 1000).toFixed(1);
  text(
    frame,
    rect.x + 2,
    rect.y + 6,
    truncate(`${longTool.name}: ${longTool.argsSummary || "working"} (${elapsedSec}s)`, w - 4),
    { fg: WIN95.text, bg: WIN95.face },
  );

  // Animated segmented blue progress bar
  const barW = w - 4;
  const barX = rect.x + 2;
  const barY = rect.y + 7;
  paint(
    frame,
    { x: barX, y: barY, columns: barW, rows: 1 },
    { fg: WIN95.text, bg: WIN95.windowBg },
  );
  const head = Math.floor((frame.time / 120) % barW);
  for (let i = 0; i < 6; i++) {
    const px = barX + ((head + i) % barW);
    setCell(
      frame.cells,
      px,
      barY,
      0x2588,
      frame.styles.style({ fg: WIN95.titleActiveStart, bg: WIN95.windowBg }),
    );
  }

  frame.animate();
}

/**
 * Classic Win95 Disk Defragmenter overlay rendered during `state.compaction.active`.
 */
export function renderDefragOverlay(frame: Frame, desktop: Rect, state: Readonly<AppState>): void {
  const w = Math.min(54, Math.max(34, desktop.columns - 6));
  const h = Math.min(14, Math.max(10, desktop.rows - 2));
  const rect = center(desktop, w, h);

  drawDropShadow(frame, rect, desktop);
  drawBevelBox(frame, rect, { sunken: false, fillBg: WIN95.face, fillFg: WIN95.text });
  drawTitlebar(
    frame,
    { x: rect.x + 1, y: rect.y + 1, columns: rect.columns - 2, rows: 1 },
    "Disk Defragmenter - Context Compaction",
    { active: true, icon: "▥", minimizable: false, maximizable: false, closable: false },
  );

  const progress = clamp(state.compaction.progress, 0, 1);
  const gridRect: Rect = {
    x: rect.x + 2,
    y: rect.y + 3,
    columns: w - 4,
    rows: Math.max(3, h - 7),
  };
  paint(frame, gridRect, { fg: WIN95.text, bg: WIN95.windowBg });

  const totalCells = gridRect.columns * gridRect.rows;
  const optimizedCount = Math.floor(totalCells * 0.65 * progress);
  const activeHead = Math.min(totalCells - 1, optimizedCount + (Math.floor(frame.time / 120) % 4));
  const readHead = Math.min(totalCells - 1, activeHead + 7);

  for (let row = 0; row < gridRect.rows; row++) {
    for (let col = 0; col < gridRect.columns; col++) {
      const idx = row * gridRect.columns + col;
      let color: Color = WIN95.defragFree;
      if (idx < optimizedCount) {
        color = WIN95.defragOptimized;
      } else if (idx === activeHead) {
        color = WIN95.defragWriting;
      } else if (idx === readHead) {
        color = WIN95.defragReading;
      } else if ((idx * 17 + 3) % 5 !== 0 && idx < Math.floor(totalCells * 0.85)) {
        color = WIN95.defragUnmoved;
      }
      setCell(
        frame.cells,
        gridRect.x + col,
        gridRect.y + row,
        0x25a0, // ■
        frame.styles.style({ fg: color, bg: WIN95.windowBg }),
      );
    }
  }

  // Progress & legend
  const infoY = gridRect.y + gridRect.rows + 1;
  const pct = Math.round(progress * 100);
  text(frame, rect.x + 2, infoY, truncate(`Defragmenting context: ${pct}% complete`, w - 4), {
    fg: WIN95.text,
    bg: WIN95.face,
    bold: true,
  });
  drawMeter(frame, { x: rect.x + 2, y: infoY + 1, columns: w - 4, rows: 1 }, progress, {
    style: { fg: WIN95.titleActiveStart, bg: WIN95.windowBg },
    track: { fg: WIN95.shadow, bg: WIN95.windowBg },
  });
  if (infoY + 2 < rect.y + rect.rows - 1) {
    text(frame, rect.x + 2, infoY + 2, truncate("■ Opt  ■ Unmoved  ■ Read  ■ Write", w - 4), {
      fg: WIN95.textMuted,
      bg: WIN95.face,
    });
  }

  frame.animate();
}

/**
 * Brief nostalgic Mini-BSOD error badge rendered near top-right of `PI.EXE` on fresh errors.
 */
export function renderMiniBsodBadge(frame: Frame, desktop: Rect, message: string): void {
  const w = Math.min(44, Math.max(24, desktop.columns - 6));
  const h = 4;
  const rect: Rect = {
    x: Math.max(desktop.x + 1, desktop.x + Math.floor((desktop.columns - w) / 2)),
    y: desktop.y + 1,
    columns: w,
    rows: h,
  };
  paint(frame, rect, { fg: WIN95.bsodText, bg: WIN95.bsodBlue });
  text(frame, rect.x + 2, rect.y + 1, " Pi 95 - FATAL EXCEPTION 0E ", {
    fg: WIN95.bsodBlue,
    bg: WIN95.light,
    bold: true,
  });
  text(frame, rect.x + 2, rect.y + 2, truncate(message, w - 4), {
    fg: WIN95.bsodText,
    bg: WIN95.bsodBlue,
  });
}

/**
 * Render native Pi extension dialog modals (`select`, `confirm`, `input`, `editor`) in Win95 chrome.
 */
export function renderDialogModal(
  frame: Frame,
  desktop: Rect,
  dialog: DialogModalState,
): DialogModalHits {
  const w = Math.min(56, Math.max(32, desktop.columns - 6));
  const h =
    dialog.kind === "select"
      ? clamp(dialog.options.length + 6, 8, Math.max(8, desktop.rows - 2))
      : dialog.kind === "editor"
        ? clamp(12, 8, Math.max(8, desktop.rows - 2))
        : 9;
  const modalRect = center(desktop, w, h);

  drawDropShadow(frame, modalRect, desktop);
  drawBevelBox(frame, modalRect, { sunken: false, fillBg: WIN95.face, fillFg: WIN95.text });
  drawTitlebar(
    frame,
    { x: modalRect.x + 1, y: modalRect.y + 1, columns: modalRect.columns - 2, rows: 1 },
    dialog.title,
    { active: true, icon: "!", minimizable: false, maximizable: false, closable: false },
  );

  const hits: DialogModalHits = {
    modalRect,
    confirmButton: null,
    cancelButton: null,
    optionRows: [],
  };

  const innerX = modalRect.x + 2;
  const innerW = modalRect.columns - 4;

  switch (dialog.kind) {
    case "confirm": {
      const msgLines = wrap(dialog.message, innerW).slice(0, 3);
      for (let i = 0; i < msgLines.length; i++) {
        text(frame, innerX, modalRect.y + 3 + i, msgLines[i] ?? "", {
          fg: WIN95.text,
          bg: WIN95.face,
        });
      }
      const btnY = modalRect.y + modalRect.rows - 2;
      hits.confirmButton = { x: innerX, y: btnY, columns: 11, rows: 1 };
      hits.cancelButton = { x: innerX + 13, y: btnY, columns: 10, rows: 1 };
      drawWin95Button(frame, hits.confirmButton, "Approve", {
        focused: dialog.selectedButton === "confirm",
      });
      drawWin95Button(frame, hits.cancelButton, "Deny", {
        focused: dialog.selectedButton === "cancel",
        danger: true,
      });
      break;
    }

    case "select": {
      const listH = Math.max(1, modalRect.rows - 5);
      const start = Math.max(0, dialog.selectedIndex - listH + 1);
      for (let row = 0; row < listH; row++) {
        const idx = start + row;
        if (idx >= dialog.options.length) {
          break;
        }
        const opt = dialog.options[idx] ?? "";
        const selected = idx === dialog.selectedIndex;
        const r: Rect = { x: innerX, y: modalRect.y + 3 + row, columns: innerW, rows: 1 };
        paint(frame, r, {
          fg: selected ? WIN95.selectionFg : WIN95.windowText,
          bg: selected ? WIN95.selectionBg : WIN95.windowBg,
        });
        text(frame, r.x + 1, r.y, truncate(opt, innerW - 2), {
          fg: selected ? WIN95.selectionFg : WIN95.windowText,
          bg: selected ? WIN95.selectionBg : WIN95.windowBg,
          bold: selected,
        });
        hits.optionRows.push({ index: idx, rect: r });
      }
      break;
    }

    case "input":
    case "editor": {
      const boxRect: Rect = {
        x: innerX,
        y: modalRect.y + 3,
        columns: innerW,
        rows: Math.max(3, modalRect.rows - 6),
      };
      drawBevelBox(frame, boxRect, {
        sunken: true,
        fillBg: WIN95.windowBg,
        fillFg: WIN95.windowText,
      });
      const shown =
        dialog.value.length > 0
          ? dialog.value
          : dialog.kind === "input" && dialog.placeholder
            ? dialog.placeholder
            : "";
      const lines = wrap(shown, Math.max(4, boxRect.columns - 2)).slice(
        0,
        Math.max(1, boxRect.rows - 2),
      );
      for (let i = 0; i < lines.length; i++) {
        text(frame, boxRect.x + 1, boxRect.y + 1 + i, lines[i] ?? "", {
          fg: dialog.value.length > 0 ? WIN95.windowText : WIN95.textMuted,
          bg: WIN95.windowBg,
        });
      }
      const btnY = modalRect.y + modalRect.rows - 2;
      hits.confirmButton = { x: innerX, y: btnY, columns: 8, rows: 1 };
      hits.cancelButton = { x: innerX + 10, y: btnY, columns: 10, rows: 1 };
      drawWin95Button(frame, hits.confirmButton, "OK", { focused: true });
      drawWin95Button(frame, hits.cancelButton, "Cancel");
      break;
    }
  }

  return hits;
}

/**
 * Render bridged Pi extension overlays wrapped in authentic Win95 dialog frames.
 */
export function renderExtensionOverlays(
  frame: Frame,
  desktop: Rect,
  state: Readonly<AppState>,
): OverlayHit[] {
  const hits: OverlayHit[] = [];
  const visible = state.overlays
    .filter((o) => !o.hidden)
    .sort((a, b) => a.focusOrder - b.focusOrder);

  for (const overlay of visible) {
    const requestedW =
      typeof overlay.options?.width === "number"
        ? overlay.options.width
        : Math.min(64, Math.max(30, desktop.columns - 8));
    const innerW = clamp(requestedW, 20, Math.max(20, desktop.columns - 4));
    let rendered: readonly string[] = [];
    try {
      rendered = overlay.component.render(innerW);
    } catch {
      continue;
    }
    const innerH = clamp(Math.max(3, rendered.length), 3, Math.max(3, desktop.rows - 4));
    const frameRect = center(desktop, innerW + 2, innerH + 3);

    drawDropShadow(frame, frameRect, desktop);
    drawBevelBox(frame, frameRect, { sunken: false, fillBg: WIN95.face, fillFg: WIN95.text });
    drawTitlebar(
      frame,
      { x: frameRect.x + 1, y: frameRect.y + 1, columns: frameRect.columns - 2, rows: 1 },
      "Pi Extension Dialog",
      { active: true, icon: "◆", minimizable: false, maximizable: false, closable: true },
    );

    const contentRect: Rect = {
      x: frameRect.x + 1,
      y: frameRect.y + 2,
      columns: innerW,
      rows: innerH,
    };
    blitAnsiLines(frame, contentRect, rendered, {
      defaultFg: WIN95.text,
      defaultBg: WIN95.face,
      fillBackground: true,
      trackCursor: !overlay.nonCapturing,
    });

    hits.push({ id: overlay.id, contentRect });
  }

  return hits;
}

/** Interactive hitboxes for the Win95 slash-command autocomplete dropdown. */
export interface AutocompleteDropdownHits {
  boxRect: Rect;
  rows: Array<{ index: number; rect: Rect }>;
}

/**
 * Render a classic Win95 dropdown listbox above PI.EXE's composer for slash-command
 * and `@file` autocomplete suggestions.
 */
export function renderAutocompleteDropdown(
  frame: Frame,
  composerRect: Rect,
  desktop: Rect,
  state: Readonly<AppState>,
): AutocompleteDropdownHits | null {
  const ac = state.autocomplete;
  if (!ac.open || ac.items.length === 0) {
    return null;
  }

  const maxVisible = Math.max(1, Math.min(7, composerRect.y - desktop.y - 3, ac.items.length));
  if (maxVisible <= 0) {
    return null;
  }

  const scrollStart = Math.max(
    0,
    Math.min(
      ac.items.length - maxVisible,
      ac.selectedIndex >= maxVisible ? ac.selectedIndex - maxVisible + 1 : 0,
    ),
  );

  const w = Math.max(26, Math.min(composerRect.columns, desktop.columns - 4));
  const h = maxVisible + 3; // top border + items + status strip + bottom border
  const x = clamp(
    composerRect.x,
    desktop.x + 1,
    Math.max(desktop.x + 1, desktop.x + desktop.columns - w - 1),
  );
  const y = Math.max(desktop.y + 1, composerRect.y - h);
  const boxRect: Rect = { x, y, columns: w, rows: h };

  drawDropShadow(frame, boxRect, desktop);
  drawBevelBox(frame, boxRect, {
    sunken: false,
    fillBg: WIN95.windowBg,
    fillFg: WIN95.windowText,
  });

  const isSlash = ac.prefix.startsWith("/") && !state.editorText.trimStart().includes(" ");
  const rows: Array<{ index: number; rect: Rect }> = [];

  for (let i = 0; i < maxVisible; i++) {
    const itemIdx = scrollStart + i;
    const item = ac.items[itemIdx];
    if (!item) {
      break;
    }
    const selected = itemIdx === ac.selectedIndex;
    const rowRect: Rect = { x: boxRect.x + 1, y: boxRect.y + 1 + i, columns: w - 2, rows: 1 };
    const fg = selected ? WIN95.selectionFg : WIN95.windowText;
    const bg = selected ? WIN95.selectionBg : WIN95.windowBg;
    paint(frame, rowRect, { fg, bg });

    const labelStr = isSlash ? `/${item.label}` : item.label;
    const maxLabel = Math.max(6, Math.min(rowRect.columns - 2, 22));
    const shownLabel = truncate(labelStr, maxLabel);
    const afterLabel = text(
      frame,
      rowRect.x + 1,
      rowRect.y,
      shownLabel,
      { fg, bg, bold: selected },
      rowRect,
    );

    if (item.description && afterLabel + 2 < rowRect.x + rowRect.columns) {
      const descAvail = rowRect.x + rowRect.columns - afterLabel - 2;
      text(
        frame,
        afterLabel + 1,
        rowRect.y,
        truncate(item.description, descAvail),
        { fg: selected ? WIN95.selectionFg : WIN95.textMuted, bg },
        rowRect,
      );
    }
    rows.push({ index: itemIdx, rect: rowRect });
  }

  // Bottom Win95 gray status strip
  const statusRect: Rect = {
    x: boxRect.x + 1,
    y: boxRect.y + boxRect.rows - 2,
    columns: Math.max(1, w - 2),
    rows: 1,
  };
  paint(frame, statusRect, { fg: WIN95.text, bg: WIN95.face });
  text(
    frame,
    statusRect.x + 1,
    statusRect.y,
    truncate(
      `${ac.selectedIndex + 1}/${ac.items.length}  [Tab] Complete  [Enter] ${isSlash ? "Run" : "Select"}`,
      Math.max(1, statusRect.columns - 2),
    ),
    { fg: WIN95.text, bg: WIN95.face },
    statusRect,
  );

  return { boxRect, rows };
}

/**
 * Render the Command Palette as a classic Win95 "Run..." dialog.
 */
export function renderPaletteModal(
  frame: Frame,
  desktop: Rect,
  state: Readonly<AppState>,
  overrideQuery?: string,
  overrideIndex?: number,
): void {
  if (!state.palette.open) {
    return;
  }
  const query = overrideQuery ?? state.palette.query;
  const selectedIdx = overrideIndex ?? state.palette.selectedIndex;
  const w = Math.min(54, Math.max(30, desktop.columns - 6));
  const h = Math.min(14, Math.max(8, desktop.rows - 4));
  const rect = center(desktop, w, h);

  drawDropShadow(frame, rect, desktop);
  drawBevelBox(frame, rect, { sunken: false, fillBg: WIN95.face, fillFg: WIN95.text });
  drawTitlebar(
    frame,
    { x: rect.x + 1, y: rect.y + 1, columns: rect.columns - 2, rows: 1 },
    "Run Command...",
    { active: true, icon: "▸", minimizable: false, maximizable: false, closable: false },
  );

  const queryRect: Rect = { x: rect.x + 2, y: rect.y + 3, columns: w - 4, rows: 1 };
  paint(frame, queryRect, { fg: WIN95.windowText, bg: WIN95.windowBg });
  text(
    frame,
    queryRect.x + 1,
    queryRect.y,
    truncate(query || "Type a command...", queryRect.columns - 2),
    {
      fg: query ? WIN95.windowText : WIN95.textMuted,
      bg: WIN95.windowBg,
    },
  );

  const queryLower = query.toLowerCase();
  const filtered = state.palette.items.filter(
    (item) =>
      queryLower.length === 0 ||
      item.label.toLowerCase().includes(queryLower) ||
      (item.description?.toLowerCase().includes(queryLower) ?? false),
  );

  const listY = rect.y + 5;
  const listH = Math.max(1, rect.y + rect.rows - 1 - listY);
  const clampedSelected = Math.min(Math.max(0, selectedIdx), Math.max(0, filtered.length - 1));
  for (let i = 0; i < Math.min(listH, filtered.length); i++) {
    const item = filtered[i];
    if (!item) {
      continue;
    }
    const selected = i === clampedSelected;
    const rowRect: Rect = { x: rect.x + 2, y: listY + i, columns: w - 4, rows: 1 };
    paint(frame, rowRect, {
      fg: selected ? WIN95.selectionFg : WIN95.text,
      bg: selected ? WIN95.selectionBg : WIN95.face,
    });
    text(frame, rowRect.x + 1, rowRect.y, truncate(item.label, rowRect.columns - 2), {
      fg: selected ? WIN95.selectionFg : WIN95.text,
      bg: selected ? WIN95.selectionBg : WIN95.face,
      bold: selected,
    });
  }
}
