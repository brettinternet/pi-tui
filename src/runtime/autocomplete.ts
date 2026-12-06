import { execFileSync } from "node:child_process";
import type { AgentSession, AgentSessionRuntime } from "@earendil-works/pi-coding-agent";
import {
  type AutocompleteItem,
  CombinedAutocompleteProvider,
  fuzzyFilter,
  type SlashCommand,
} from "@earendil-works/pi-tui";
import type { AppStore } from "../state/store.ts";

/** Demo model catalog used for `/model` completions and `Alt+P` picker in `--demo` mode. */
export const DEMO_MODELS: ReadonlyArray<{
  provider: string;
  id: string;
  name: string;
}> = [
  { provider: "anthropic", id: "claude-opus-4-5", name: "Claude Opus 4.5" },
  { provider: "anthropic", id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
  { provider: "openai", id: "gpt-5.4", name: "GPT-5.4" },
  { provider: "google", id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
];

const ALL_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

const BUILTIN_PI_COMMANDS: ReadonlyArray<{
  name: string;
  description: string;
  argumentHint?: string;
}> = [
  {
    name: "model",
    description: "Select model (opens selector or switches directly)",
    argumentHint: "[provider/id]",
  },
  { name: "thinking", description: "Select thinking level", argumentHint: "[level]" },
  { name: "resume", description: "Resume a previous Pi session" },
  { name: "tree", description: "Navigate the session tree" },
  { name: "fork", description: "Fork from an earlier user message" },
  { name: "new", description: "Start a new session" },
  { name: "compact", description: "Compact conversation context", argumentHint: "[instructions]" },
  { name: "settings", description: "Open Pi settings selector" },
  { name: "theme", description: "Open Pi theme selector" },
  { name: "login", description: "Login with an OAuth provider", argumentHint: "[provider]" },
  { name: "name", description: "Set session display name", argumentHint: "<name>" },
  { name: "copy", description: "Copy last assistant message to clipboard" },
  { name: "export", description: "Export session to HTML", argumentHint: "[path]" },
  { name: "reload", description: "Reload extensions, skills, prompts, and themes" },
  { name: "hotkeys", description: "Show keyboard shortcuts" },
  { name: "help", description: "Show commands and keyboard shortcuts" },
  { name: "quit", description: "Exit pitui" },
];

const PITUI_COMMANDS: ReadonlyArray<SlashCommand> = [
  {
    name: "skin",
    description: "Switch UI skin live (modern | win95)",
    argumentHint: "[modern|win95]",
    getArgumentCompletions: (prefix) => {
      const options: AutocompleteItem[] = [
        { value: "modern", label: "modern", description: "Kinetic Craft animated dark skin" },
        { value: "win95", label: "win95", description: "Retro Pi 95 desktop + Clippy" },
      ];
      const matches = fuzzyFilter(options, prefix, (item) => item.label);
      return matches.length > 0 ? matches : null;
    },
  },
  {
    name: "live",
    description: "Toggle pi-live-codex voice mode",
  },
  {
    name: "clippy",
    description: "Show or hide Clippy (Pi 95)",
  },
  {
    name: "drawer",
    description: "Toggle Modern inspector drawer",
    argumentHint: "[session|tools|context|diff]",
    getArgumentCompletions: (prefix) => {
      const options: AutocompleteItem[] = [
        { value: "session", label: "session", description: "Session metadata & status" },
        { value: "tools", label: "tools", description: "Tool execution history" },
        { value: "context", label: "context", description: "Context window usage & cost" },
        { value: "diff", label: "diff", description: "Cumulative edit diff stats" },
      ];
      const matches = fuzzyFilter(options, prefix, (item) => item.label);
      return matches.length > 0 ? matches : null;
    },
  },
  {
    name: "palette",
    description: "Open the command palette",
    argumentHint: "[query]",
  },
];

const DEMO_ONLY_COMMANDS: ReadonlyArray<SlashCommand> = [
  { name: "confirm", description: "Demo: trigger confirmation dialog + Clippy" },
  { name: "error", description: "Demo: trigger error shake + retry toast" },
  { name: "tour", description: "Demo: replay the interactive showcase tour" },
];

function detectFdPath(): string | null {
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(cmd, ["fd"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 800,
    })
      .trim()
      .split(/\r?\n/)[0];
    return out && out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

export interface AutocompleteContext {
  cwd: string;
  demoMode: boolean;
  getSession: () => AgentSession | null;
  getRuntime: () => AgentSessionRuntime | null;
}

/** Build the Pi-compatible slash command + argument + `@file` autocomplete provider. */
export function buildAutocompleteProvider(
  ctx: AutocompleteContext,
  fdPath: string | null = null,
): CombinedAutocompleteProvider {
  const session = ctx.getSession();
  const runtime = ctx.getRuntime();
  const commands: SlashCommand[] = [];
  const seenNames = new Set<string>();

  const pushCommand = (cmd: SlashCommand): void => {
    if (seenNames.has(cmd.name)) {
      return;
    }
    seenNames.add(cmd.name);
    commands.push(cmd);
  };

  for (const cmd of PITUI_COMMANDS) {
    pushCommand(cmd);
  }
  if (ctx.demoMode) {
    for (const cmd of DEMO_ONLY_COMMANDS) {
      pushCommand(cmd);
    }
  }

  for (const builtin of BUILTIN_PI_COMMANDS) {
    const cmd: SlashCommand = {
      name: builtin.name,
      description: builtin.description,
      ...(builtin.argumentHint ? { argumentHint: builtin.argumentHint } : {}),
    };

    if (builtin.name === "model") {
      cmd.getArgumentCompletions = (prefix) => {
        const models = session
          ? session.scopedModels.length > 0
            ? session.scopedModels.map((entry) => entry.model)
            : (runtime?.services.modelRuntime.getAvailableSnapshot() ?? [])
          : ctx.demoMode
            ? DEMO_MODELS
            : [];
        if (models.length === 0) {
          return null;
        }
        const items = models.map((m) => ({
          id: m.id,
          provider: m.provider,
          name: m.name ?? m.id,
          label: `${m.provider}/${m.id}`,
        }));
        const matches = fuzzyFilter(items, prefix, (m) => `${m.id} ${m.provider} ${m.label}`);
        return matches.length > 0
          ? matches.map((m) => ({
              value: m.label,
              label: m.id,
              description: m.provider,
            }))
          : null;
      };
    } else if (builtin.name === "thinking") {
      cmd.getArgumentCompletions = (prefix) => {
        const levels = session ? session.getAvailableThinkingLevels() : [...ALL_THINKING_LEVELS];
        const matches = fuzzyFilter(levels, prefix, (lvl) => lvl);
        return matches.length > 0 ? matches.map((lvl) => ({ value: lvl, label: lvl })) : null;
      };
    } else if (builtin.name === "login") {
      cmd.getArgumentCompletions = (prefix) => {
        const providers = runtime?.services.modelRuntime.getProviders() ?? [];
        if (providers.length === 0) {
          return null;
        }
        const matches = fuzzyFilter([...providers], prefix, (p) => `${p.id} ${p.name ?? p.id}`);
        return matches.length > 0
          ? matches.map((p) => ({ value: p.id, label: p.id, description: p.name ?? p.id }))
          : null;
      };
    }

    pushCommand(cmd);
  }

  if (session) {
    // 1. Registered extension commands (preserving their argument completions)
    const extCommands = session.extensionRunner.getRegisteredCommands?.() ?? [];
    for (const extCmd of extCommands) {
      const invocationName =
        "invocationName" in extCmd && typeof extCmd.invocationName === "string"
          ? extCmd.invocationName
          : extCmd.name;
      pushCommand({
        name: invocationName,
        description: extCmd.description ?? "[extension]",
        ...(extCmd.getArgumentCompletions
          ? { getArgumentCompletions: extCmd.getArgumentCompletions }
          : {}),
      });
    }

    // 2. Prompt templates
    for (const template of session.promptTemplates ?? []) {
      pushCommand({
        name: template.name,
        description: template.description ? `[template] ${template.description}` : "[template]",
      });
    }

    // 3. Skills (/skill:<name>) when enabled
    if (session.settingsManager.getEnableSkillCommands()) {
      const skills = session.resourceLoader.getSkills().skills ?? [];
      for (const skill of skills) {
        pushCommand({
          name: `skill:${skill.name}`,
          description: skill.description ? `[skill] ${skill.description}` : "[skill]",
        });
      }
    }
  }

  return new CombinedAutocompleteProvider(commands, ctx.cwd, fdPath);
}

/** Check whether the current single-line editor text is inside a slash command name (no space yet). */
export function isInSlashCommandNameContext(text: string): boolean {
  if (text.includes("\n")) {
    return false;
  }
  const trimmedStart = text.trimStart();
  return trimmedStart.startsWith("/") && !trimmedStart.includes(" ");
}

/** Check whether editor text should automatically open slash-command or `@file` autocomplete. */
export function shouldAutoTriggerAutocomplete(text: string): boolean {
  if (text.length === 0 || text.includes("\n")) {
    return false;
  }
  const trimmedStart = text.trimStart();
  if (trimmedStart.startsWith("/")) {
    return true;
  }
  // Auto-trigger on @file tokens (matches Pi's Editor symbol trigger)
  return /(?:^|\s)@[^\s]*$/.test(text);
}

export interface AutocompleteApplyOutcome {
  kind: "none" | "applied" | "submit";
  nextText?: string;
}

export interface AutocompleteController {
  rebuildProvider(): void;
  onEditorTextChange(text: string): void;
  trigger(text: string, options?: { force?: boolean }): Promise<void>;
  moveSelection(delta: number): void;
  applySelected(editorText: string): AutocompleteApplyOutcome;
  confirmSelected(editorText: string): AutocompleteApplyOutcome;
  selectIndex(index: number, editorText: string): AutocompleteApplyOutcome;
  cancel(): void;
  dispose(): void;
}

/** Reactive slash-command & argument autocomplete controller synced with `AppStore`. */
export function createAutocompleteController(
  store: AppStore,
  ctx: AutocompleteContext,
): AutocompleteController {
  const fdPath = detectFdPath();
  let provider = buildAutocompleteProvider(ctx, fdPath);
  let requestSeq = 0;
  let activeAbort: AbortController | null = null;
  let suppressedForText: string | null = null;

  const rebuildProvider = (): void => {
    provider = buildAutocompleteProvider(ctx, fdPath);
  };

  const cancelPending = (): void => {
    activeAbort?.abort();
    activeAbort = null;
  };

  const trigger = async (text: string, options: { force?: boolean } = {}): Promise<void> => {
    cancelPending();
    const force = options.force ?? false;
    if (!force && !shouldAutoTriggerAutocomplete(text)) {
      if (store.getState().autocomplete.open) {
        store.closeAutocomplete();
      }
      return;
    }

    const seq = ++requestSeq;
    const abort = new AbortController();
    activeAbort = abort;

    try {
      const lines = text.split("\n");
      const cursorLine = Math.max(0, lines.length - 1);
      const cursorCol = (lines[cursorLine] ?? "").length;
      const result = await provider.getSuggestions(lines, cursorLine, cursorCol, {
        signal: abort.signal,
        force,
      });

      if (seq !== requestSeq || abort.signal.aborted) {
        return;
      }

      if (!result || result.items.length === 0) {
        if (store.getState().autocomplete.open) {
          store.closeAutocomplete();
        }
        return;
      }

      store.setAutocomplete({
        open: true,
        prefix: result.prefix,
        items: result.items.map((item) => ({
          value: item.value,
          label: item.label,
          description: item.description,
        })),
      });
    } catch {
      if (seq === requestSeq && store.getState().autocomplete.open) {
        store.closeAutocomplete();
      }
    }
  };

  const onEditorTextChange = (text: string): void => {
    if (suppressedForText !== null && text !== suppressedForText) {
      suppressedForText = null;
    }
    if (suppressedForText !== null && text === suppressedForText) {
      return;
    }
    if (!shouldAutoTriggerAutocomplete(text)) {
      cancelPending();
      if (store.getState().autocomplete.open) {
        store.closeAutocomplete();
      }
      return;
    }
    void trigger(text, { force: false });
  };

  const applyItem = (
    editorText: string,
    index: number,
    submitOnSlashCommandName: boolean,
  ): AutocompleteApplyOutcome => {
    const ac = store.getState().autocomplete;
    if (!ac.open || ac.items.length === 0) {
      return { kind: "none" };
    }
    const clampedIdx = Math.max(0, Math.min(ac.items.length - 1, index));
    const selected = ac.items[clampedIdx];
    if (!selected) {
      return { kind: "none" };
    }

    const submitsCommand =
      submitOnSlashCommandName &&
      ac.prefix.startsWith("/") &&
      isInSlashCommandNameContext(editorText);

    const lines = editorText.split("\n");
    const cursorLine = Math.max(0, lines.length - 1);
    const cursorCol = (lines[cursorLine] ?? "").length;
    const applied = provider.applyCompletion(lines, cursorLine, cursorCol, selected, ac.prefix);
    const nextText = applied.lines.join("\n");

    cancelPending();
    store.closeAutocomplete();

    if (submitsCommand) {
      return { kind: "submit", nextText: nextText.trim() };
    }

    // If Tab completed a command name (now ends with space like "/model "), refresh argument completions!
    if (ac.prefix.startsWith("/") && isInSlashCommandNameContext(editorText)) {
      void trigger(nextText, { force: false });
    } else {
      // Prevent immediately reopening the exact same completion menu on an already-completed argument
      suppressedForText = nextText;
    }

    return { kind: "applied", nextText };
  };

  return {
    rebuildProvider,
    onEditorTextChange,
    trigger,
    moveSelection(delta) {
      store.moveAutocompleteSelection(delta);
    },
    applySelected(editorText) {
      return applyItem(editorText, store.getState().autocomplete.selectedIndex, false);
    },
    confirmSelected(editorText) {
      return applyItem(editorText, store.getState().autocomplete.selectedIndex, true);
    },
    selectIndex(index, editorText) {
      return applyItem(editorText, index, true);
    },
    cancel() {
      cancelPending();
      suppressedForText = store.getState().editorText;
      store.closeAutocomplete();
    },
    dispose() {
      cancelPending();
    },
  };
}
