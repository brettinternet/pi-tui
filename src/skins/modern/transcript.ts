import {
  createMarkdown,
  drawLines,
  drawMeter,
  type Frame,
  type Line,
  paint,
  type Rect,
  text,
  truncate,
  widthOf,
  wrap,
} from "tui";
import { type Accordion, createAccordion, mixHex, tokenBloomProgress } from "../../state/motion.ts";
import type { AppState, SkinActions, ToolCallState, TranscriptItem } from "../../state/types.ts";
import {
  createModernTuiTheme,
  MODERN_PALETTE,
  type ResolvedAccent,
  rectContains,
} from "./theme.ts";

const BLOOM_DURATION_MS = 380;
const SETTLE_FLASH_MS = 420;
const COPIED_FEEDBACK_MS = 1400;
const MAX_TOOL_BODY_LINES = 14;
const MAX_THINKING_LINES = 10;

interface MarkdownSegment {
  kind: "markdown" | "code";
  lang?: string;
  content: string;
}

/** Split markdown text into prose segments and fenced code blocks for Copy pills. */
function splitMarkdownBlocks(source: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  const lines = source.split("\n");
  let proseLines: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceLang = "";
  let codeLines: string[] = [];

  const flushProse = () => {
    if (proseLines.length > 0) {
      const joined = proseLines.join("\n");
      if (joined.trim().length > 0) {
        segments.push({ kind: "markdown", content: joined });
      }
      proseLines = [];
    }
  };

  for (const line of lines) {
    if (!inFence) {
      const match = /^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)/.exec(line);
      if (match?.[1]) {
        flushProse();
        inFence = true;
        fenceChar = match[1][0] ?? "`";
        fenceLen = match[1].length;
        fenceLang = match[2] ?? "";
        codeLines = [];
      } else {
        proseLines.push(line);
      }
    } else {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        segments.push({
          kind: "code",
          lang: fenceLang || "text",
          content: codeLines.join("\n"),
        });
        inFence = false;
        fenceLang = "";
        codeLines = [];
      } else {
        codeLines.push(line);
      }
    }
  }

  if (inFence) {
    segments.push({
      kind: "code",
      lang: fenceLang || "text",
      content: codeLines.join("\n"),
    });
  } else {
    flushProse();
  }

  return segments;
}

function formatDuration(startedAt: number, endedAt?: number): string {
  const ms = Math.max(0, (endedAt ?? Date.now()) - startedAt);
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

export type TranscriptHitAction =
  | { kind: "tool"; toolId: string }
  | { kind: "thinking"; itemId: string }
  | { kind: "copy"; blockKey: string; content: string }
  | { kind: "welcome-palette" }
  | { kind: "welcome-tools" }
  | { kind: "welcome-drawer" };

interface HitRegion {
  rect: Rect;
  action: TranscriptHitAction;
}

type RowDrawer = (frame: Frame, x: number, y: number, width: number, clip: Rect) => void;

export interface TranscriptView {
  render(frame: Frame, rect: Rect, state: Readonly<AppState>, accent: ResolvedAccent): void;
  scrollBy(delta: number): boolean;
  scrollPage(direction: -1 | 1): boolean;
  scrollToTop(): boolean;
  scrollToBottom(): boolean;
  handleClick(x: number, y: number, frame: Frame, actions: SkinActions): boolean;
  lastRect(): Rect | null;
  reset(): void;
}

export function createTranscriptView(): TranscriptView {
  let scrollOffset = 0;
  let stickToEnd = true;
  let lastViewportRows = 1;
  let lastTotalRows = 0;
  let viewportRect: Rect | null = null;
  let hitRegions: HitRegion[] = [];

  // Per-entity spring & timing caches
  const toolAccordions = new Map<string, Accordion>();
  const thinkingAccordions = new Map<string, Accordion>();
  const toolSettledAt = new Map<string, number>();
  const chunkSeenAt = new Map<string, number>();
  const copiedUntil = new Map<string, number>();

  let cachedMdStyles: Frame["styles"] | null = null;
  let cachedMdAccent = "";
  let mdRenderer: ReturnType<typeof createMarkdown> | null = null;

  function getMarkdown(frame: Frame, accentHex: `#${string}`): ReturnType<typeof createMarkdown> {
    if (!mdRenderer || cachedMdStyles !== frame.styles || cachedMdAccent !== accentHex) {
      cachedMdStyles = frame.styles;
      cachedMdAccent = accentHex;
      mdRenderer = createMarkdown(frame.styles, createModernTuiTheme(accentHex));
    }
    return mdRenderer;
  }

  function getToolAccordion(tool: ToolCallState): Accordion {
    let acc = toolAccordions.get(tool.id);
    if (!acc) {
      acc = createAccordion(tool.expanded, { stiffness: 240, damping: 26, precision: 0.005 });
      toolAccordions.set(tool.id, acc);
    }
    if (acc.expanded !== tool.expanded) {
      acc.setExpanded(tool.expanded);
    }
    return acc;
  }

  function getThinkingAccordion(itemId: string, expanded: boolean): Accordion {
    let acc = thinkingAccordions.get(itemId);
    if (!acc) {
      acc = createAccordion(expanded, { stiffness: 240, damping: 26, precision: 0.005 });
      thinkingAccordions.set(itemId, acc);
    }
    if (acc.expanded !== expanded) {
      acc.setExpanded(expanded);
    }
    return acc;
  }

  function renderWelcome(
    frame: Frame,
    rect: Rect,
    state: Readonly<AppState>,
    accent: ResolvedAccent,
  ): void {
    paint(frame, rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.canvas });
    if (rect.columns < 12 || rect.rows < 5) {
      return;
    }

    const centerY = rect.y + Math.floor(rect.rows / 2) - 2;
    const centerX = rect.x + Math.floor(rect.columns / 2);

    // Subtle static geometric dot-grid field (0% CPU at rest), cleared around the center hero
    const dotStepX = rect.columns >= 90 ? 6 : 5;
    const dotStepY = 3;
    const dotStyle = frame.styles.style({ fg: "#1b1f2d", bg: MODERN_PALETTE.canvas });
    const heroTop = centerY - 1;
    const heroBottom = centerY + 4;
    const heroHalfW = Math.min(Math.floor(rect.columns * 0.38), 32);
    for (let ry = 1; ry < rect.rows - 1; ry += dotStepY) {
      const sy = rect.y + ry;
      for (let rx = 2; rx < rect.columns - 2; rx += dotStepX) {
        const sx = rect.x + rx;
        if (sy >= heroTop && sy <= heroBottom && Math.abs(sx - centerX) <= heroHalfW) {
          continue;
        }
        text(frame, sx, sy, "·", dotStyle, rect);
      }
    }

    // Minimal Teenage Engineering / Linear crest
    const crest = "◆  pi";
    const crestX = Math.max(rect.x + 1, centerX - Math.floor(widthOf(crest) / 2));
    text(
      frame,
      crestX,
      Math.max(rect.y, centerY),
      "◆",
      { fg: accent.glow, bg: MODERN_PALETTE.canvas, bold: true },
      rect,
    );
    text(
      frame,
      crestX + 3,
      Math.max(rect.y, centerY),
      "pi",
      { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.canvas, bold: true },
      rect,
    );

    // Subtle session subtitle (model + branch)
    const metaParts: string[] = [];
    if (state.modelId) {
      metaParts.push(state.modelId);
    }
    if (state.gitBranch) {
      metaParts.push(state.gitBranch);
    }
    if (metaParts.length > 0 && centerY + 1 < rect.y + rect.rows) {
      const meta = truncate(metaParts.join(" · "), Math.max(4, rect.columns - 4));
      const metaX = Math.max(rect.x + 1, centerX - Math.floor(widthOf(meta) / 2));
      text(
        frame,
        metaX,
        centerY + 1,
        meta,
        { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.canvas },
        rect,
      );
    }

    // 3 clickable quick-hint pills
    const pillRow = centerY + 3;
    if (pillRow < rect.y + rect.rows - 1) {
      const pills: Array<{ label: string; action: TranscriptHitAction }> = [
        { label: " Ctrl+K Palette ", action: { kind: "welcome-palette" } },
        { label: " Ctrl+O Tools ", action: { kind: "welcome-tools" } },
        { label: " Alt+I Inspector ", action: { kind: "welcome-drawer" } },
      ];
      const gap = 2;
      const totalWidth =
        pills.reduce((acc, p) => acc + widthOf(p.label), 0) + gap * (pills.length - 1);

      if (totalWidth <= rect.columns - 2) {
        let px = Math.max(rect.x + 1, centerX - Math.floor(totalWidth / 2));
        for (const pill of pills) {
          const w = widthOf(pill.label);
          const pillRect: Rect = { x: px, y: pillRow, columns: w, rows: 1 };
          const hovered = rectContains(pillRect, frame.pointer.x, frame.pointer.y);
          text(
            frame,
            px,
            pillRow,
            pill.label,
            {
              fg: hovered ? MODERN_PALETTE.ink : MODERN_PALETTE.secondary,
              bg: hovered ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.elevated,
            },
            rect,
          );
          hitRegions.push({ rect: pillRect, action: pill.action });
          px += w + gap;
        }
      }
    }
  }

  function buildRows(
    frame: Frame,
    contentWidth: number,
    state: Readonly<AppState>,
    accent: ResolvedAccent,
  ): { rows: RowDrawer[]; needsAnimation: boolean } {
    const rows: RowDrawer[] = [];
    let needsAnimation = false;
    const md = getMarkdown(frame, accent.primary);
    const innerWidth = Math.max(8, contentWidth - 4);

    const pushBlank = () => {
      rows.push(() => {
        // Blank spacer row
      });
    };

    for (let idx = 0; idx < state.transcript.length; idx++) {
      const item = state.transcript[idx] as TranscriptItem;
      if (idx > 0) {
        pushBlank();
      }

      if (item.kind === "user") {
        const wrapped = wrap(item.text, Math.max(8, innerWidth - 2));
        const lines = wrapped.length > 0 ? wrapped : [""];
        for (const line of lines) {
          rows.push((f, x, y, width, clip) => {
            paint(
              f,
              { x: x + 1, y, columns: Math.max(1, width - 2), rows: 1 },
              {
                fg: MODERN_PALETTE.ink,
                bg: MODERN_PALETTE.surface,
              },
            );
            text(
              f,
              x + 1,
              y,
              "▎",
              { fg: MODERN_PALETTE.userAccent, bg: MODERN_PALETTE.surface },
              clip,
            );
            text(f, x + 3, y, line, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.surface }, clip);
          });
        }
        continue;
      }

      if (item.kind === "system") {
        const color =
          item.level === "error"
            ? MODERN_PALETTE.error
            : item.level === "warning"
              ? MODERN_PALETTE.warning
              : MODERN_PALETTE.muted;
        const icon = item.level === "error" ? "✕" : item.level === "warning" ? "▲" : "·";
        const wrapped = wrap(item.text, Math.max(8, innerWidth - 2));
        for (let i = 0; i < wrapped.length; i++) {
          const line = wrapped[i] ?? "";
          const prefix = i === 0 ? `${icon} ` : "  ";
          rows.push((f, x, y, _w, clip) => {
            text(f, x + 1, y, `${prefix}${line}`, { fg: color, bg: MODERN_PALETTE.canvas }, clip);
          });
        }
        continue;
      }

      if (item.kind === "compaction") {
        const tokenNote =
          item.tokensBefore !== undefined
            ? ` (${Math.round(item.tokensBefore / 1000)}k tokens)`
            : "";
        const label = `◈ Context compacted${tokenNote}`;
        rows.push((f, x, y, _w, clip) => {
          text(
            f,
            x + 1,
            y,
            label,
            { fg: MODERN_PALETTE.warning, bg: MODERN_PALETTE.canvas, bold: true },
            clip,
          );
        });
        const summaryLines = wrap(item.summary, Math.max(8, innerWidth - 2)).slice(0, 3);
        for (const line of summaryLines) {
          rows.push((f, x, y, _w, clip) => {
            text(
              f,
              x + 3,
              y,
              line,
              { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.canvas, italic: true },
              clip,
            );
          });
        }
        continue;
      }

      if (item.kind === "tool") {
        const tool = item.tool;
        const acc = getToolAccordion(tool);
        const bodyRaw = tool.output || tool.partialOutput;
        const bodyLines = bodyRaw.length > 0 ? wrap(bodyRaw, Math.max(8, innerWidth - 3)) : [];
        const cappedLines = bodyLines.slice(0, MAX_TOOL_BODY_LINES);
        const visibleBodyHeight = acc.heightFor(cappedLines.length, frame);
        if (acc.moving) {
          needsAnimation = true;
        }

        // Track completion settle flash
        let settleProgress = 1;
        if (tool.status === "running") {
          needsAnimation = true;
          toolSettledAt.delete(tool.id);
        } else {
          let settledAt = toolSettledAt.get(tool.id);
          if (settledAt === undefined) {
            settledAt = frame.time;
            toolSettledAt.set(tool.id, settledAt);
          }
          settleProgress = tokenBloomProgress(settledAt, frame.time, SETTLE_FLASH_MS);
          if (settleProgress < 1) {
            needsAnimation = true;
          }
        }

        const totalCardRows = 1 + visibleBodyHeight;
        const travelRow =
          tool.status === "running"
            ? Math.floor((frame.time / 140) % Math.max(2, totalCardRows + 1))
            : -1;

        // Tool card header row
        rows.push((f, x, y, width, clip) => {
          const cardWidth = Math.max(1, width - 2);
          const headerRect: Rect = { x: x + 1, y, columns: cardWidth, rows: 1 };
          const hovered = rectContains(headerRect, f.pointer.x, f.pointer.y);
          const bg = hovered ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.elevated;

          paint(f, headerRect, { fg: MODERN_PALETTE.ink, bg });
          hitRegions.push({ rect: headerRect, action: { kind: "tool", toolId: tool.id } });

          const borderColor =
            tool.status === "running"
              ? travelRow === 0
                ? "#22d3ee"
                : "#06b6d4"
              : tool.status === "error"
                ? mixHex("#fb7185", MODERN_PALETTE.error, settleProgress, 8)
                : mixHex("#6ee7b7", MODERN_PALETTE.success, settleProgress, 8);

          text(f, x + 1, y, "│", { fg: borderColor, bg, bold: tool.status === "running" }, clip);

          const icon =
            tool.status === "running"
              ? (["◐", "◓", "◑", "◒"][Math.floor(f.time / 120) % 4] ?? "◐")
              : tool.status === "error"
                ? "✗"
                : "✓";
          const iconColor =
            tool.status === "running"
              ? "#22d3ee"
              : tool.status === "error"
                ? mixHex("#ffffff", MODERN_PALETTE.error, settleProgress, 8)
                : mixHex("#ffffff", MODERN_PALETTE.success, settleProgress, 8);

          const chevron = tool.expanded ? "▾" : "▸";
          let cx = text(f, x + 3, y, `${icon} `, { fg: iconColor, bg, bold: true }, clip);
          cx = text(f, cx, y, tool.name, { fg: MODERN_PALETTE.ink, bg, bold: true }, clip);

          // Right-side metadata: diff micro-bar + duration + chevron
          const dur = formatDuration(tool.startedAt, tool.endedAt);
          const diffText = tool.diff ? `+${tool.diff.added} -${tool.diff.removed}` : "";
          const diffBarCols = tool.diff && cardWidth >= 46 ? 6 : 0;
          const rightWidth =
            (diffText ? widthOf(diffText) + 2 : 0) +
            (diffBarCols > 0 ? diffBarCols + 1 : 0) +
            widthOf(dur) +
            4;

          const argsBudget = Math.max(0, x + 1 + cardWidth - rightWidth - cx - 2);
          if (tool.argsSummary && argsBudget > 4) {
            text(
              f,
              cx + 1,
              y,
              truncate(tool.argsSummary, argsBudget),
              { fg: MODERN_PALETTE.secondary, bg },
              clip,
            );
          }

          let rx = x + 1 + cardWidth - rightWidth;
          if (tool.diff && rx > cx + 2) {
            const totalDiff = Math.max(1, tool.diff.added + tool.diff.removed);
            if (diffBarCols > 0) {
              drawMeter(
                f,
                { x: rx, y, columns: diffBarCols, rows: 1 },
                tool.diff.added / totalDiff,
                {
                  style: { fg: MODERN_PALETTE.diffAdd, bg },
                  track: { fg: MODERN_PALETTE.diffRemove, bg },
                },
              );
              rx += diffBarCols + 1;
            }
            rx = text(f, rx, y, `+${tool.diff.added}`, { fg: MODERN_PALETTE.diffAdd, bg }, clip);
            rx = text(
              f,
              rx + 1,
              y,
              `-${tool.diff.removed}`,
              { fg: MODERN_PALETTE.diffRemove, bg },
              clip,
            );
            rx += 1;
          }

          rx = text(f, rx, y, dur, { fg: MODERN_PALETTE.muted, bg }, clip);
          text(f, rx + 1, y, chevron, { fg: MODERN_PALETTE.muted, bg }, clip);
        });

        // Accordion body rows
        for (let b = 0; b < visibleBodyHeight; b++) {
          const bodyLine = cappedLines[b] ?? "";
          const rowIndexInCard = b + 1;
          rows.push((f, x, y, width, clip) => {
            const cardWidth = Math.max(1, width - 2);
            paint(
              f,
              { x: x + 1, y, columns: cardWidth, rows: 1 },
              {
                fg: MODERN_PALETTE.secondary,
                bg: MODERN_PALETTE.surface,
              },
            );
            const isHighlighted = tool.status === "running" && travelRow === rowIndexInCard;
            const borderColor = isHighlighted
              ? "#22d3ee"
              : tool.status === "error"
                ? MODERN_PALETTE.error
                : MODERN_PALETTE.borderStrong;
            text(
              f,
              x + 1,
              y,
              "│",
              { fg: borderColor, bg: MODERN_PALETTE.surface, bold: isHighlighted },
              clip,
            );
            text(
              f,
              x + 3,
              y,
              truncate(bodyLine, Math.max(1, cardWidth - 3)),
              { fg: MODERN_PALETTE.secondary, bg: MODERN_PALETTE.surface },
              clip,
            );
          });
        }
        continue;
      }

      // Assistant message
      if (item.thinking.length > 0) {
        const thinkAcc = getThinkingAccordion(item.id, item.thinkingExpanded);
        const thinkLines = wrap(item.thinking, Math.max(8, innerWidth - 3)).slice(
          0,
          MAX_THINKING_LINES,
        );
        const visibleThink = thinkAcc.heightFor(thinkLines.length, frame);
        if (thinkAcc.moving) {
          needsAnimation = true;
        }

        rows.push((f, x, y, width, clip) => {
          const label = `◇ Thinking ${item.thinkingExpanded ? "▾" : "▸"}`;
          const hitRect: Rect = {
            x: x + 1,
            y,
            columns: Math.min(width - 2, widthOf(label) + 2),
            rows: 1,
          };
          const hovered = rectContains(hitRect, f.pointer.x, f.pointer.y);
          text(
            f,
            x + 1,
            y,
            label,
            {
              fg: hovered ? "#a78bfa" : "#8b5cf6",
              bg: MODERN_PALETTE.canvas,
              italic: true,
            },
            clip,
          );
          hitRegions.push({ rect: hitRect, action: { kind: "thinking", itemId: item.id } });
        });

        for (let ti = 0; ti < visibleThink; ti++) {
          const tLine = thinkLines[ti] ?? "";
          rows.push((f, x, y, _w, clip) => {
            text(f, x + 1, y, "┆", { fg: "#4c367a", bg: MODERN_PALETTE.canvas }, clip);
            text(
              f,
              x + 3,
              y,
              tLine,
              { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.canvas, italic: true },
              clip,
            );
          });
        }
      }

      // Compute token bloom progress from latest chunk
      let latestBloom = 1;
      if (item.chunks.length > 0) {
        const lastIdx = item.chunks.length - 1;
        const chunkKey = `${item.id}:${lastIdx}`;
        let seenAt = chunkSeenAt.get(chunkKey);
        if (seenAt === undefined) {
          seenAt = frame.time;
          chunkSeenAt.set(chunkKey, seenAt);
        }
        latestBloom = tokenBloomProgress(seenAt, frame.time, BLOOM_DURATION_MS);
        if (latestBloom < 1) {
          needsAnimation = true;
        }
      }
      if (item.streaming) {
        needsAnimation = true;
      }

      const segments = splitMarkdownBlocks(item.text);
      let codeBlockIndex = 0;

      // Render assistant segments
      for (let sIdx = 0; sIdx < segments.length; sIdx++) {
        const seg = segments[sIdx];
        if (!seg) {
          continue;
        }
        const isLastSegment = sIdx === segments.length - 1;

        if (seg.kind === "code") {
          const blockKey = `${item.id}:code:${codeBlockIndex}`;
          codeBlockIndex += 1;
          const lang = seg.lang ?? "text";
          const codeContent = seg.content;
          const copiedExpiry = copiedUntil.get(blockKey) ?? 0;
          const isCopied = copiedExpiry > frame.time;
          if (isCopied) {
            needsAnimation = true;
          }

          // Code block header with language badge + clickable [Copy] pill
          rows.push((f, x, y, width, clip) => {
            const boxW = Math.max(8, width - 2);
            paint(
              f,
              { x: x + 1, y, columns: boxW, rows: 1 },
              {
                fg: MODERN_PALETTE.secondary,
                bg: MODERN_PALETTE.elevated,
              },
            );
            text(
              f,
              x + 2,
              y,
              lang,
              { fg: MODERN_PALETTE.muted, bg: MODERN_PALETTE.elevated, bold: true },
              clip,
            );

            const pillText = isCopied ? " ✓ Copied " : " Copy ";
            const pillW = widthOf(pillText);
            const pillX = x + 1 + boxW - pillW - 1;
            if (pillX > x + 2 + widthOf(lang) + 1) {
              const pillRect: Rect = { x: pillX, y, columns: pillW, rows: 1 };
              const hovered = rectContains(pillRect, f.pointer.x, f.pointer.y);
              text(
                f,
                pillX,
                y,
                pillText,
                {
                  fg: isCopied
                    ? MODERN_PALETTE.success
                    : hovered
                      ? MODERN_PALETTE.ink
                      : MODERN_PALETTE.secondary,
                  bg: hovered ? MODERN_PALETTE.elevatedHover : MODERN_PALETTE.border,
                  bold: isCopied,
                },
                clip,
              );
              hitRegions.push({
                rect: pillRect,
                action: { kind: "copy", blockKey, content: codeContent },
              });
            }
          });

          const rawCodeLines = codeContent.split("\n");
          for (const rawLine of rawCodeLines) {
            const wrappedCode = wrap(rawLine || " ", Math.max(6, innerWidth - 2));
            for (const cLine of wrappedCode) {
              rows.push((f, x, y, width, clip) => {
                const boxW = Math.max(8, width - 2);
                paint(
                  f,
                  { x: x + 1, y, columns: boxW, rows: 1 },
                  {
                    fg: MODERN_PALETTE.codeInk,
                    bg: MODERN_PALETTE.codeBg,
                  },
                );
                text(
                  f,
                  x + 2,
                  y,
                  cLine,
                  { fg: MODERN_PALETTE.codeInk, bg: MODERN_PALETTE.codeBg },
                  clip,
                );
              });
            }
          }
          continue;
        }

        // Prose markdown segment rendered via tui's createMarkdown + drawLines
        const mdLines: Line[] = md.lines(seg.content, Math.max(8, innerWidth));
        for (let lIdx = 0; lIdx < mdLines.length; lIdx++) {
          const line = mdLines[lIdx] ?? [];
          const isTailLine = isLastSegment && lIdx >= mdLines.length - 2;
          const isVeryLastLine = isLastSegment && lIdx === mdLines.length - 1;
          const applyBloom = isTailLine && latestBloom < 1;

          rows.push((f, x, y, width, clip) => {
            const lineRect: Rect = { x: x + 1, y, columns: Math.max(1, width - 2), rows: 1 };
            let endX = x + 1;

            if (applyBloom) {
              const bloomFg = mixHex(accent.glow, MODERN_PALETTE.ink, latestBloom, 16);
              const bloomStyle = f.styles.style({ fg: bloomFg, bg: MODERN_PALETTE.canvas });
              for (const span of line) {
                endX = text(f, endX, y, span.text, bloomStyle, lineRect);
              }
            } else {
              drawLines(f, lineRect, [line], 0);
              for (const span of line) {
                endX += widthOf(span.text);
              }
            }

            // Luminous breathing cursor while streaming
            if (isVeryLastLine && item.streaming && endX < x + width - 1) {
              const pulse = 0.5 + 0.5 * Math.sin((f.time / 1000) * 6.2);
              const cursorColor = mixHex(accent.dim, accent.glow, pulse, 8);
              text(
                f,
                endX,
                y,
                "▍",
                { fg: cursorColor, bg: MODERN_PALETTE.canvas, bold: true },
                clip,
              );
            }
          });
        }
      }

      // If assistant is streaming but has no text yet, show breathing cursor
      if (item.streaming && segments.length === 0) {
        rows.push((f, x, y, _w, clip) => {
          const pulse = 0.5 + 0.5 * Math.sin((f.time / 1000) * 6.2);
          const cursorColor = mixHex(accent.dim, accent.glow, pulse, 8);
          text(f, x + 1, y, "▍", { fg: cursorColor, bg: MODERN_PALETTE.canvas, bold: true }, clip);
        });
      }
    }

    return { rows, needsAnimation };
  }

  return {
    render(frame, rect, state, accent) {
      viewportRect = rect;
      hitRegions = [];
      lastViewportRows = Math.max(1, rect.rows);

      if (rect.columns <= 0 || rect.rows <= 0) {
        return;
      }

      if (state.transcript.length === 0) {
        lastTotalRows = 0;
        scrollOffset = 0;
        stickToEnd = true;
        renderWelcome(frame, rect, state, accent);
        return;
      }

      paint(frame, rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.canvas });

      const contentWidth = Math.max(4, rect.columns - 1);
      const { rows, needsAnimation } = buildRows(frame, contentWidth, state, accent);
      lastTotalRows = rows.length;

      const maxOffset = Math.max(0, rows.length - rect.rows);
      if (stickToEnd) {
        scrollOffset = maxOffset;
      } else {
        scrollOffset = Math.max(0, Math.min(maxOffset, scrollOffset));
      }

      const contentClip: Rect = {
        x: rect.x,
        y: rect.y,
        columns: contentWidth,
        rows: rect.rows,
      };

      for (let rowIdx = 0; rowIdx < rect.rows; rowIdx++) {
        const virtualIdx = scrollOffset + rowIdx;
        if (virtualIdx >= rows.length) {
          break;
        }
        const drawer = rows[virtualIdx];
        if (drawer) {
          drawer(frame, rect.x, rect.y + rowIdx, contentWidth, contentClip);
        }
      }

      // Subtle right-edge scrollbar when content overflows
      if (rows.length > rect.rows && rect.columns >= 3) {
        const barX = rect.x + rect.columns - 1;
        const thumbHeight = Math.max(1, Math.round((rect.rows * rect.rows) / rows.length));
        const thumbTop =
          maxOffset > 0 ? Math.round(((rect.rows - thumbHeight) * scrollOffset) / maxOffset) : 0;
        const trackStyle = frame.styles.style({ fg: "#181c28", bg: MODERN_PALETTE.canvas });
        const thumbStyle = frame.styles.style({
          fg: MODERN_PALETTE.subtle,
          bg: MODERN_PALETTE.canvas,
        });

        for (let r = 0; r < rect.rows; r++) {
          const inThumb = r >= thumbTop && r < thumbTop + thumbHeight;
          text(
            frame,
            barX,
            rect.y + r,
            inThumb ? "┃" : "│",
            inThumb ? thumbStyle : trackStyle,
            rect,
          );
        }
      }

      if (needsAnimation) {
        frame.animate();
      }
    },

    scrollBy(delta) {
      const maxOffset = Math.max(0, lastTotalRows - lastViewportRows);
      const next = Math.max(0, Math.min(maxOffset, scrollOffset + delta));
      const changed = next !== scrollOffset;
      scrollOffset = next;
      stickToEnd = next >= maxOffset;
      return changed;
    },

    scrollPage(direction) {
      const step = Math.max(1, lastViewportRows - 2);
      return this.scrollBy(direction * step);
    },

    scrollToTop() {
      const changed = scrollOffset !== 0;
      scrollOffset = 0;
      stickToEnd = lastTotalRows <= lastViewportRows;
      return changed;
    },

    scrollToBottom() {
      const maxOffset = Math.max(0, lastTotalRows - lastViewportRows);
      const changed = scrollOffset !== maxOffset;
      scrollOffset = maxOffset;
      stickToEnd = true;
      return changed;
    },

    handleClick(x, y, frame, actions) {
      for (let i = hitRegions.length - 1; i >= 0; i--) {
        const hit = hitRegions[i];
        if (!hit || !rectContains(hit.rect, x, y)) {
          continue;
        }
        switch (hit.action.kind) {
          case "tool":
            actions.toggleToolExpanded(hit.action.toolId);
            return true;
          case "thinking":
            actions.toggleThinkingExpanded(hit.action.itemId);
            return true;
          case "copy":
            frame.copy(hit.action.content);
            copiedUntil.set(hit.action.blockKey, frame.time + COPIED_FEEDBACK_MS);
            return true;
          case "welcome-palette":
            actions.openPalette();
            return true;
          case "welcome-tools":
            actions.toggleToolsExpanded();
            return true;
          case "welcome-drawer":
            actions.toggleDrawer();
            return true;
        }
      }
      return false;
    },

    lastRect() {
      return viewportRect;
    },

    reset() {
      scrollOffset = 0;
      stickToEnd = true;
      hitRegions = [];
      toolAccordions.clear();
      thinkingAccordions.clear();
      toolSettledAt.clear();
      chunkSeenAt.clear();
      copiedUntil.clear();
    },
  };
}
