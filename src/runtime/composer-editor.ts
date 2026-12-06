import type { Key } from "tui";

const MAC_ALT_KEY_MAP: Record<string, string> = {
  "∫": "b",
  ƒ: "f",
  "∂": "d",
  "¥": "y",
  π: "p",
  "˜": "n",
  "˚": "k",
  "¨": "u",
};

const MAX_HISTORY = 100;
const MAX_UNDO = 80;

interface EditorSnapshot {
  text: string;
  cursor: number;
}

function isWordChar(ch: string): boolean {
  return ch.length > 0 && !/\s/.test(ch) && !/[.,;:!?'"()[\]{}<>/\\|`~@#$%^&*+=-]/.test(ch);
}

function clampCursor(text: string, cursor: number): number {
  return Math.max(0, Math.min(text.length, cursor));
}

function charBefore(text: string, index: number): number {
  if (index <= 0) {
    return 0;
  }
  // Step back over UTF-16 surrogate pairs cleanly
  const prev = index - 1;
  const code = text.charCodeAt(prev);
  if (code >= 0xdc00 && code <= 0xdfff && prev > 0) {
    const lead = text.charCodeAt(prev - 1);
    if (lead >= 0xd800 && lead <= 0xdbff) {
      return prev - 1;
    }
  }
  return prev;
}

function charAfter(text: string, index: number): number {
  if (index >= text.length) {
    return text.length;
  }
  const code = text.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const trail = text.charCodeAt(index + 1);
    if (trail >= 0xdc00 && trail <= 0xdfff) {
      return index + 2;
    }
  }
  return index + 1;
}

function wordBefore(text: string, index: number): number {
  let at = clampCursor(text, index);
  while (at > 0 && !isWordChar(text[charBefore(text, at)] ?? "")) {
    at = charBefore(text, at);
  }
  while (at > 0 && isWordChar(text[charBefore(text, at)] ?? "")) {
    at = charBefore(text, at);
  }
  return at;
}

function wordAfter(text: string, index: number): number {
  let at = clampCursor(text, index);
  while (at < text.length && !isWordChar(text[at] ?? "")) {
    at = charAfter(text, at);
  }
  while (at < text.length && isWordChar(text[at] ?? "")) {
    at = charAfter(text, at);
  }
  return at;
}

function lineBounds(text: string, cursor: number): { start: number; end: number } {
  const start = cursor === 0 ? 0 : text.lastIndexOf("\n", cursor - 1) + 1;
  const nlAfter = text.indexOf("\n", cursor);
  const end = nlAfter < 0 ? text.length : nlAfter;
  return { start, end };
}

function normalizedLetter(key: Key): string {
  if (key.name !== "char") {
    return "";
  }
  const raw = (key.base === "space" ? " " : key.base || key.text).toLowerCase();
  if (key.alt) {
    return MAC_ALT_KEY_MAP[raw] ?? raw;
  }
  return raw;
}

export interface ComposerEditResult {
  handled: boolean;
  submitted?: string;
  text: string;
  cursor: number;
  textChanged: boolean;
  cursorChanged: boolean;
}

/**
 * Shared readline/Emacs-style prompt editor with multi-line cursor movement,
 * word navigation (`Alt+B`/`Alt+F`/`Alt+Left`/`Alt+Right`), kill ring
 * (`Ctrl+K`/`Ctrl+U`/`Ctrl+W`/`Alt+Backspace`/`Alt+D` + `Ctrl+Y` yank),
 * undo (`Ctrl+-`/`Ctrl+_`), character transpose (`Ctrl+T`), and prompt history
 * (`Up`/`Down`/`Ctrl+P`/`Ctrl+N`).
 */
export class ComposerEditor {
  private history: string[] = [];
  private historyIndex = -1;
  private historyDraft = "";
  private killBuffer = "";
  private undoStack: EditorSnapshot[] = [];

  recordHistory(prompt: string): void {
    const trimmed = prompt.trim();
    if (trimmed.length === 0) {
      return;
    }
    if (this.history[this.history.length - 1] !== trimmed) {
      this.history.push(trimmed);
      if (this.history.length > MAX_HISTORY) {
        this.history.shift();
      }
    }
    this.historyIndex = -1;
    this.historyDraft = "";
  }

  private pushUndo(text: string, cursor: number): void {
    const prev = this.undoStack[this.undoStack.length - 1];
    if (prev && prev.text === text && prev.cursor === cursor) {
      return;
    }
    this.undoStack.push({ text, cursor });
    if (this.undoStack.length > MAX_UNDO) {
      this.undoStack.shift();
    }
  }

  private resetHistoryBrowse(): void {
    this.historyIndex = -1;
    this.historyDraft = "";
  }

  handleKey(key: Key, text: string, rawCursor: number): ComposerEditResult {
    const cursor = clampCursor(text, rawCursor);
    const noop: ComposerEditResult = {
      handled: false,
      text,
      cursor,
      textChanged: false,
      cursorChanged: false,
    };

    if (key.event === "release") {
      return noop;
    }

    const move = (nextCursor: number): ComposerEditResult => {
      const clamped = clampCursor(text, nextCursor);
      return {
        handled: true,
        text,
        cursor: clamped,
        textChanged: false,
        cursorChanged: clamped !== cursor,
      };
    };

    const mutate = (
      nextText: string,
      nextCursor: number,
      options: { recordUndo?: boolean; resetHistory?: boolean } = {},
    ): ComposerEditResult => {
      if (options.recordUndo !== false && nextText !== text) {
        this.pushUndo(text, cursor);
      }
      if (options.resetHistory !== false) {
        this.resetHistoryBrowse();
      }
      const clamped = clampCursor(nextText, nextCursor);
      return {
        handled: true,
        text: nextText,
        cursor: clamped,
        textChanged: nextText !== text,
        cursorChanged: clamped !== cursor,
      };
    };

    const killRange = (start: number, end: number): ComposerEditResult => {
      const lo = clampCursor(text, Math.min(start, end));
      const hi = clampCursor(text, Math.max(start, end));
      if (lo === hi) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      this.killBuffer = text.slice(lo, hi);
      return mutate(`${text.slice(0, lo)}${text.slice(hi)}`, lo);
    };

    const letter = normalizedLetter(key);
    const isCtrl = (ch: string) => key.ctrl && !key.alt && key.name === "char" && letter === ch;
    const isAlt = (ch: string) => key.alt && !key.ctrl && key.name === "char" && letter === ch;

    // 1. Submit / Newline / Paste
    if (key.name === "enter" && !key.shift && !key.alt && !key.ctrl) {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      this.recordHistory(trimmed);
      this.undoStack = [];
      return {
        handled: true,
        submitted: trimmed,
        text: "",
        cursor: 0,
        textChanged: text.length > 0,
        cursorChanged: cursor !== 0,
      };
    }

    if (key.name === "newline" || (key.name === "enter" && (key.shift || key.alt)) || isCtrl("j")) {
      return mutate(`${text.slice(0, cursor)}\n${text.slice(cursor)}`, cursor + 1);
    }

    if (key.name === "paste" && key.text.length > 0) {
      const normalized = key.text.replace(/\r\n|\r/g, "\n");
      return mutate(
        `${text.slice(0, cursor)}${normalized}${text.slice(cursor)}`,
        cursor + normalized.length,
      );
    }

    // 2. Undo (Ctrl+- or Ctrl+_)
    if (isCtrl("-") || isCtrl("_")) {
      const prev = this.undoStack.pop();
      if (!prev) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      return mutate(prev.text, prev.cursor, { recordUndo: false });
    }

    // 3. Horizontal & Word Movement
    if (key.name === "left") {
      return move(key.alt || key.ctrl ? wordBefore(text, cursor) : charBefore(text, cursor));
    }
    if (key.name === "right") {
      return move(key.alt || key.ctrl ? wordAfter(text, cursor) : charAfter(text, cursor));
    }
    if (isCtrl("b")) {
      return move(charBefore(text, cursor));
    }
    if (isCtrl("f")) {
      return move(charAfter(text, cursor));
    }
    if (isAlt("b")) {
      return move(wordBefore(text, cursor));
    }
    if (isAlt("f")) {
      return move(wordAfter(text, cursor));
    }
    if (key.name === "home" || isCtrl("a")) {
      return move(lineBounds(text, cursor).start);
    }
    if (key.name === "end" || isCtrl("e")) {
      return move(lineBounds(text, cursor).end);
    }

    // 4. Vertical multi-line traversal & Prompt History (Up / Ctrl+P, Down / Ctrl+N)
    if ((key.name === "up" && !key.shift && !key.alt && !key.ctrl) || isCtrl("p")) {
      const { start } = lineBounds(text, cursor);
      if (start > 0) {
        const col = cursor - start;
        const prevEnd = start - 1;
        const prevStart = prevEnd === 0 ? 0 : text.lastIndexOf("\n", prevEnd - 1) + 1;
        return move(Math.min(prevEnd, prevStart + col));
      }
      if (this.history.length === 0) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      if (this.historyIndex === -1) {
        this.historyDraft = text;
        this.historyIndex = this.history.length - 1;
      } else if (this.historyIndex > 0) {
        this.historyIndex -= 1;
      }
      const entry = this.history[this.historyIndex] ?? "";
      return mutate(entry, entry.length, { resetHistory: false });
    }

    if ((key.name === "down" && !key.shift && !key.alt && !key.ctrl) || isCtrl("n")) {
      const { start, end } = lineBounds(text, cursor);
      if (end < text.length) {
        const col = cursor - start;
        const nextStart = end + 1;
        const nlAfter = text.indexOf("\n", nextStart);
        const nextEnd = nlAfter < 0 ? text.length : nlAfter;
        return move(Math.min(nextEnd, nextStart + col));
      }
      if (this.historyIndex === -1) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      if (this.historyIndex < this.history.length - 1) {
        this.historyIndex += 1;
        const entry = this.history[this.historyIndex] ?? "";
        return mutate(entry, entry.length, { resetHistory: false });
      }
      const draft = this.historyDraft;
      this.resetHistoryBrowse();
      return mutate(draft, draft.length, { resetHistory: false });
    }

    // 5. Deletions & Kill Ring
    if (key.name === "backspace") {
      if (key.alt || key.ctrl) {
        return killRange(wordBefore(text, cursor), cursor);
      }
      if (cursor === 0) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      const prev = charBefore(text, cursor);
      return mutate(`${text.slice(0, prev)}${text.slice(cursor)}`, prev);
    }

    if (isCtrl("h")) {
      if (cursor === 0) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      const prev = charBefore(text, cursor);
      return mutate(`${text.slice(0, prev)}${text.slice(cursor)}`, prev);
    }

    if (isCtrl("w")) {
      return killRange(wordBefore(text, cursor), cursor);
    }

    if (key.name === "delete") {
      if (key.alt || key.ctrl) {
        return killRange(cursor, wordAfter(text, cursor));
      }
      if (cursor >= text.length) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      const next = charAfter(text, cursor);
      return mutate(`${text.slice(0, cursor)}${text.slice(next)}`, cursor);
    }

    if (isCtrl("d") && text.length > 0) {
      if (cursor >= text.length) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      const next = charAfter(text, cursor);
      return mutate(`${text.slice(0, cursor)}${text.slice(next)}`, cursor);
    }

    if (isAlt("d")) {
      return killRange(cursor, wordAfter(text, cursor));
    }

    if (isCtrl("u")) {
      const { start } = lineBounds(text, cursor);
      if (cursor === start && cursor > 0) {
        return killRange(cursor - 1, cursor);
      }
      return killRange(start, cursor);
    }

    if (isCtrl("k")) {
      const { end } = lineBounds(text, cursor);
      if (cursor === end && cursor < text.length) {
        return killRange(cursor, cursor + 1);
      }
      return killRange(cursor, end);
    }

    if (isCtrl("y")) {
      if (this.killBuffer.length === 0) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      return mutate(
        `${text.slice(0, cursor)}${this.killBuffer}${text.slice(cursor)}`,
        cursor + this.killBuffer.length,
      );
    }

    if (isCtrl("t")) {
      if (text.length < 2 || cursor === 0) {
        return { handled: true, text, cursor, textChanged: false, cursorChanged: false };
      }
      const pivot = cursor === text.length ? charBefore(text, cursor) : cursor;
      const leftStart = charBefore(text, pivot);
      const rightEnd = charAfter(text, pivot);
      const leftChar = text.slice(leftStart, pivot);
      const rightChar = text.slice(pivot, rightEnd);
      return mutate(
        `${text.slice(0, leftStart)}${rightChar}${leftChar}${text.slice(rightEnd)}`,
        rightEnd,
      );
    }

    // 6. Regular character insertion
    if (key.name === "char" && !key.ctrl && !key.alt) {
      const ch = key.text.length > 0 ? key.text : key.base === "space" ? " " : "";
      if (ch.length > 0) {
        return mutate(`${text.slice(0, cursor)}${ch}${text.slice(cursor)}`, cursor + ch.length);
      }
    }

    return noop;
  }

  reset(): void {
    this.historyIndex = -1;
    this.historyDraft = "";
    this.undoStack = [];
  }
}
