import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { KeybindingsManager as PiKeybindingsManagerType } from "@earendil-works/pi-coding-agent";
import {
  type KeyId,
  setKeybindings,
  TUI_KEYBINDINGS,
  KeybindingsManager as TuiKeybindingsManager,
} from "@earendil-works/pi-tui";

type KeybindingDefinition = {
  defaultKeys: KeyId | KeyId[];
  description: string;
};

type KeybindingUserMap = Record<string, KeyId | KeyId[]>;

function isWindowsKeybindings(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return platform === "win32" || Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP);
}

const WINDOWS_KEYBINDINGS = isWindowsKeybindings();

/** Pi application keybinding defaults mirroring `@earendil-works/pi-coding-agent`. */
export const PI_APP_KEYBINDINGS: Record<string, KeybindingDefinition> = {
  "app.interrupt": { defaultKeys: "escape", description: "Cancel or abort" },
  "app.clear": { defaultKeys: "ctrl+c", description: "Clear editor" },
  "app.exit": { defaultKeys: "ctrl+d", description: "Exit when editor is empty" },
  "app.suspend": {
    defaultKeys: process.platform === "win32" ? [] : "ctrl+z",
    description: "Suspend to background",
  },
  "app.thinking.cycle": { defaultKeys: "shift+tab", description: "Cycle thinking level" },
  "app.thinking.save": { defaultKeys: "ctrl+s", description: "Save thinking level" },
  "app.model.cycleForward": { defaultKeys: "ctrl+p", description: "Cycle to next model" },
  "app.model.cycleBackward": {
    defaultKeys: WINDOWS_KEYBINDINGS ? "alt+p" : "shift+ctrl+p",
    description: "Cycle to previous model",
  },
  "app.model.select": { defaultKeys: "ctrl+l", description: "Open model selector" },
  "app.tools.expand": { defaultKeys: "ctrl+o", description: "Toggle tool output" },
  "app.thinking.toggle": { defaultKeys: "ctrl+t", description: "Toggle thinking blocks" },
  "app.session.toggleNamedFilter": {
    defaultKeys: "ctrl+n",
    description: "Toggle named session filter",
  },
  "app.editor.external": { defaultKeys: "ctrl+g", description: "Open external editor" },
  "app.message.copy": {
    defaultKeys: "ctrl+x",
    description: "Copy selection or last assistant message",
  },
  "app.message.followUp": {
    defaultKeys: WINDOWS_KEYBINDINGS ? "ctrl+q" : "alt+enter",
    description: "Queue follow-up message",
  },
  "app.message.dequeue": {
    defaultKeys: WINDOWS_KEYBINDINGS ? "alt+q" : "alt+up",
    description: "Restore queued messages",
  },
  "app.clipboard.pasteImage": {
    defaultKeys: WINDOWS_KEYBINDINGS ? ["alt+v", "ctrl+v"] : "ctrl+v",
    description: "Paste files, images, or text from clipboard",
  },
  "app.session.new": { defaultKeys: [], description: "Start a new session" },
  "app.session.tree": { defaultKeys: [], description: "Open session tree" },
  "app.session.fork": { defaultKeys: [], description: "Fork current session" },
  "app.session.resume": { defaultKeys: [], description: "Resume a session" },
  "app.tree.foldOrUp": {
    defaultKeys:
      process.platform === "darwin" ? ["alt+left", "ctrl+left"] : ["ctrl+left", "alt+left"],
    description: "Fold tree branch or move up",
  },
  "app.tree.unfoldOrDown": {
    defaultKeys:
      process.platform === "darwin" ? ["alt+right", "ctrl+right"] : ["ctrl+right", "alt+right"],
    description: "Unfold tree branch or move down",
  },
  "app.tree.editLabel": { defaultKeys: "shift+l", description: "Edit tree label" },
  "app.tree.toggleLabelTimestamp": {
    defaultKeys: "shift+t",
    description: "Toggle tree label timestamps",
  },
  "app.session.togglePath": { defaultKeys: "ctrl+p", description: "Toggle session path display" },
  "app.session.toggleSort": { defaultKeys: "ctrl+s", description: "Toggle session sort mode" },
  "app.session.rename": { defaultKeys: "ctrl+r", description: "Rename session" },
  "app.session.delete": { defaultKeys: "ctrl+d", description: "Delete session" },
  "app.session.deleteNoninvasive": {
    defaultKeys: "ctrl+backspace",
    description: "Delete session when query is empty",
  },
  "app.models.save": { defaultKeys: "ctrl+s", description: "Save model selection" },
  "app.models.enableAll": { defaultKeys: "ctrl+a", description: "Enable all models" },
  "app.models.clearAll": { defaultKeys: "ctrl+x", description: "Clear all models" },
  "app.models.toggleProvider": {
    defaultKeys: "ctrl+p",
    description: "Toggle all models for provider",
  },
  "app.models.reorderUp": { defaultKeys: "alt+up", description: "Move model up in order" },
  "app.models.reorderDown": { defaultKeys: "alt+down", description: "Move model down in order" },
  "app.tree.filter.default": { defaultKeys: "ctrl+d", description: "Tree filter: default view" },
  "app.tree.filter.noTools": {
    defaultKeys: "ctrl+t",
    description: "Tree filter: hide tool results",
  },
  "app.tree.filter.userOnly": {
    defaultKeys: "ctrl+u",
    description: "Tree filter: user messages only",
  },
  "app.tree.filter.labeledOnly": {
    defaultKeys: "ctrl+l",
    description: "Tree filter: labeled entries only",
  },
  "app.tree.filter.all": { defaultKeys: "ctrl+a", description: "Tree filter: show all entries" },
  "app.tree.filter.cycleForward": {
    defaultKeys: "ctrl+o",
    description: "Tree filter: cycle forward",
  },
  "app.tree.filter.cycleBackward": {
    defaultKeys: "shift+ctrl+o",
    description: "Tree filter: cycle backward",
  },
};

export const ALL_PI_KEYBINDINGS: Record<string, KeybindingDefinition> = {
  ...(TUI_KEYBINDINGS as Record<string, KeybindingDefinition>),
  ...PI_APP_KEYBINDINGS,
};

const LEGACY_KEYBINDING_MIGRATIONS: Record<string, string> = {
  cursorUp: "tui.editor.cursorUp",
  cursorDown: "tui.editor.cursorDown",
  cursorLeft: "tui.editor.cursorLeft",
  cursorRight: "tui.editor.cursorRight",
  cursorWordLeft: "tui.editor.cursorWordLeft",
  cursorWordRight: "tui.editor.cursorWordRight",
  cursorLineStart: "tui.editor.cursorLineStart",
  cursorLineEnd: "tui.editor.cursorLineEnd",
  pageUp: "tui.editor.pageUp",
  pageDown: "tui.editor.pageDown",
  deleteCharBackward: "tui.editor.deleteCharBackward",
  deleteCharForward: "tui.editor.deleteCharForward",
  deleteWordBackward: "tui.editor.deleteWordBackward",
  deleteWordForward: "tui.editor.deleteWordForward",
  deleteToLineStart: "tui.editor.deleteToLineStart",
  deleteToLineEnd: "tui.editor.deleteToLineEnd",
  newLine: "tui.input.newLine",
  submit: "tui.input.submit",
  tab: "tui.input.tab",
  copy: "tui.input.copy",
  selectUp: "tui.select.up",
  selectDown: "tui.select.down",
  selectPageUp: "tui.select.pageUp",
  selectPageDown: "tui.select.pageDown",
  selectConfirm: "tui.select.confirm",
  selectCancel: "tui.select.cancel",
  interrupt: "app.interrupt",
  clear: "app.clear",
  exit: "app.exit",
  suspend: "app.suspend",
  cycleThinkingLevel: "app.thinking.cycle",
  cycleModelForward: "app.model.cycleForward",
  cycleModelBackward: "app.model.cycleBackward",
  selectModel: "app.model.select",
  expandTools: "app.tools.expand",
  toggleThinking: "app.thinking.toggle",
  toggleSessionNamedFilter: "app.session.toggleNamedFilter",
  externalEditor: "app.editor.external",
  followUp: "app.message.followUp",
  dequeue: "app.message.dequeue",
  pasteImage: "app.clipboard.pasteImage",
  newSession: "app.session.new",
  tree: "app.session.tree",
  fork: "app.session.fork",
  resume: "app.session.resume",
  renameSession: "app.session.rename",
  deleteSession: "app.session.delete",
};

function isValidKeyValue(value: unknown): value is KeyId | KeyId[] {
  if (typeof value === "string") {
    return value.length > 0;
  }
  if (Array.isArray(value)) {
    return value.every((entry) => typeof entry === "string" && entry.length > 0);
  }
  return false;
}

/** Load and normalize user keybindings from `<agentDir>/keybindings.json`. */
export function loadUserKeybindings(agentDir: string): KeybindingUserMap {
  const filePath = join(agentDir, "keybindings.json");
  if (!existsSync(filePath)) {
    return {};
  }
  try {
    const rawText = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const parsed: unknown = JSON.parse(rawText);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: KeybindingUserMap = {};
    for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (rawKey === "$schema") {
        continue;
      }
      const key = LEGACY_KEYBINDING_MIGRATIONS[rawKey] ?? rawKey;
      if (isValidKeyValue(value)) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/** Pi-compatible keybindings manager exposing `getEffectiveConfig()` for extension shortcuts. */
export class PituiKeybindingsManager extends TuiKeybindingsManager {
  getEffectiveConfig(): Record<string, KeyId | KeyId[]> {
    return this.getResolvedBindings() as Record<string, KeyId | KeyId[]>;
  }

  getDisplayKeys(action: string): string {
    const keys = this.getKeys(action as never);
    return keys.join(" / ");
  }
}

/**
 * Create a Pi-compatible `KeybindingsManager` loaded from `<agentDir>/keybindings.json`
 * and register it globally with `@earendil-works/pi-tui` so Pi's selector components
 * (ModelSelectorComponent, SessionSelectorComponent, TreeSelectorComponent, etc.)
 * honor the user's exact keybindings.
 */
export function createPiKeybindings(
  agentDir: string,
  userOverrides?: KeybindingUserMap,
): PituiKeybindingsManager & PiKeybindingsManagerType {
  const userConfig = userOverrides ?? loadUserKeybindings(agentDir);
  const manager = new PituiKeybindingsManager(ALL_PI_KEYBINDINGS, userConfig);
  setKeybindings(manager);
  return manager as PituiKeybindingsManager & PiKeybindingsManagerType;
}
