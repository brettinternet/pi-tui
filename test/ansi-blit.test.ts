import { describe, expect, test } from "bun:test";
import { CURSOR_MARKER } from "@earendil-works/pi-tui";
import { createTestApp, type Frame, rowText } from "tui";
import {
  type AnsiBlitOptions,
  blitAnsiLines,
  FAKE_CURSOR_END,
  FAKE_CURSOR_START,
} from "../src/bridge/ansi-blit.ts";

function renderBlit(
  columns: number,
  rows: number,
  rect: { x: number; y: number; columns: number; rows: number },
  lines: readonly string[],
  options?: AnsiBlitOptions,
) {
  let capturedFrame: Frame | undefined;
  let blitResult: ReturnType<typeof blitAnsiLines> | undefined;
  const app = createTestApp({
    columns,
    rows,
    view: (frame) => {
      capturedFrame = frame;
      blitResult = blitAnsiLines(frame, rect, lines, options);
    },
  });
  app.settle();
  if (!capturedFrame || !blitResult) {
    throw new Error("Expected frame to be rendered");
  }
  return { app, frame: capturedFrame, result: blitResult };
}

describe("blitAnsiLines", () => {
  test("parses 16-color, 256-color, truecolor (semicolon & colon), attributes, and resets", () => {
    const line =
      "\x1b[1;3;4;31;44mRed\x1b[0m " +
      "\x1b[38;5;196;48;5;236m256\x1b[0m " +
      "\x1b[38;2;18;52;86;48;2;10;20;30mRGB\x1b[0m " +
      "\x1b[38:2::255:128:0;9mCol\x1b[0m";

    const { frame } = renderBlit(40, 3, { x: 0, y: 0, columns: 40, rows: 3 }, [line]);
    const text = rowText(frame.cells, 0).trimEnd();
    expect(text).toBe("Red 256 RGB Col");

    // "Red" at col 0: bold(1) | italic(4) | underline(8) = 13, fg=1 (red), bg=4 (blue)
    const redStyle = frame.cells.styles[0] ?? 0;
    expect(frame.styles.foregrounds[redStyle]).toBe(1);
    expect(frame.styles.backgrounds[redStyle]).toBe(4);
    expect(frame.styles.attributes[redStyle]).toBe(1 | 4 | 8);

    // "256" at col 4: fg=196, bg=236
    const s256 = frame.cells.styles[4] ?? 0;
    expect(frame.styles.foregrounds[s256]).toBe(196);
    expect(frame.styles.backgrounds[s256]).toBe(236);

    // "RGB" at col 8: fg=0x1000000 | 0x123456, bg=0x1000000 | 0x0a141e
    const sRgb = frame.cells.styles[8] ?? 0;
    expect(frame.styles.foregrounds[sRgb]).toBe(0x1000000 | 0x123456);
    expect(frame.styles.backgrounds[sRgb]).toBe(0x1000000 | 0x0a141e);

    // "Col" at col 12: colon truecolor #ff8000 + strikethrough(32)
    const sCol = frame.cells.styles[12] ?? 0;
    expect(frame.styles.foregrounds[sCol]).toBe(0x1000000 | 0xff8000);
    expect(frame.styles.attributes[sCol]).toBe(32);
  });

  test("parses OSC 8 hyperlinks with BEL and ST terminators", () => {
    const line =
      "See \x1b]8;;https://example.com\x07Docs\x1b]8;;\x07 and \x1b]8;id=1;https://pi.dev\x1b\\Pi\x1b]8;;\x1b\\";
    const { frame } = renderBlit(30, 2, { x: 0, y: 0, columns: 30, rows: 2 }, [line]);

    expect(rowText(frame.cells, 0).trimEnd()).toBe("See Docs and Pi");

    const plainStyle = frame.cells.styles[0] ?? 0;
    expect(frame.styles.links[plainStyle]).toBe("");

    const docsStyle = frame.cells.styles[4] ?? 0;
    expect(frame.styles.links[docsStyle]).toBe("https://example.com");

    const andStyle = frame.cells.styles[9] ?? 0;
    expect(frame.styles.links[andStyle]).toBe("");

    const piStyle = frame.cells.styles[13] ?? 0;
    expect(frame.styles.links[piStyle]).toBe("https://pi.dev");
  });

  test("handles wide CJK characters and clips cleanly to rect without out-of-bounds writes", () => {
    const { frame } = renderBlit(12, 4, { x: 2, y: 1, columns: 5, rows: 2 }, [
      "你好世界!",
      "ABCDEFGHIJK",
      "SHOULD_NOT_APPEAR",
    ]);

    // Row 0 and Row 3 must remain completely empty
    expect(rowText(frame.cells, 0).trim()).toBe("");
    expect(rowText(frame.cells, 3).trim()).toBe("");

    // Row 1 has 5 cols starting at x=2: "你好" takes 4 cells, 3rd wide char won't fit -> blank
    const row1 = rowText(frame.cells, 1);
    expect(row1.slice(0, 2)).toBe("  ");
    expect(row1.slice(2, 4)).toBe("你好");
    expect(row1.slice(5).trim()).toBe("");

    // Row 2 clipped to 5 chars: "ABCDE" at x=2..6
    const row2 = rowText(frame.cells, 2);
    expect(row2.slice(2, 7)).toBe("ABCDE");
    expect(row2.slice(7).trim()).toBe("");
  });

  test("maps CURSOR_MARKER to frame.cursor and handles FAKE_CURSOR markers", () => {
    // Hardware cursor present: CURSOR_MARKER immediately followed by FAKE_CURSOR drops fake inversion
    const lineWithHardware = `> hi${CURSOR_MARKER}${FAKE_CURSOR_START} ${FAKE_CURSOR_END}`;
    const hw = renderBlit(20, 2, { x: 1, y: 1, columns: 15, rows: 1 }, [lineWithHardware], {
      trackCursor: true,
    });
    expect(hw.frame.cursor).toEqual({ x: 5, y: 1 });
    expect(hw.result.cursor).toEqual({ x: 5, y: 1 });
    const hwCursorCellStyle = hw.frame.cells.styles[1 * 20 + 5] ?? 0;
    expect((hw.frame.styles.attributes[hwCursorCellStyle] ?? 0) & 16).toBe(0);

    // Unfocused fake cursor (no CURSOR_MARKER): renders inverse video
    const lineWithFakeOnly = `> ${FAKE_CURSOR_START}X${FAKE_CURSOR_END}`;
    const fake = renderBlit(20, 2, { x: 0, y: 0, columns: 15, rows: 1 }, [lineWithFakeOnly], {
      trackCursor: true,
    });
    expect(fake.frame.cursor).toBeNull();
    const fakeCellStyle = fake.frame.cells.styles[2] ?? 0;
    expect((fake.frame.styles.attributes[fakeCellStyle] ?? 0) & 16).toBe(16);
  });

  test("never throws when rect is partially or completely outside frame bounds", () => {
    const out = renderBlit(10, 4, { x: -3, y: -1, columns: 20, rows: 10 }, [
      "0123456789ABCDEF",
      "hello world!",
    ]);
    expect(rowText(out.frame.cells, 0).trimEnd()).toBe("lo world!");
  });
});
