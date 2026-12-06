import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
  type AssistantMessageEvent,
  type ImageContent,
  modelsAreEqual,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  type AgentSessionEvent,
  type AgentSessionRuntime,
  type AgentSessionRuntimeDiagnostic,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  createCodemodeExtension,
  createEventBus,
  createMcpExtension,
  createToolSearchExtension,
  detectSupportedImageMimeTypeFromFile,
  type EventBusController,
  getAgentDir,
  LoginDialogComponent,
  ModelSelectorComponent,
  OAuthSelectorComponent,
  type KeybindingsManager as PiKeybindingsManagerType,
  resolveCliModel,
  resolveModelScopeWithDiagnostics,
  SessionManager,
  SessionSelectorComponent,
  type SettingsCallbacks,
  type SettingsConfig,
  SettingsManager,
  SettingsSelectorComponent,
  ThemeSelectorComponent,
  ThinkingSelectorComponent,
  TreeSelectorComponent,
} from "@earendil-works/pi-coding-agent";
import { type Component, type KeyId, matchesKey, type OverlayHandle } from "@earendil-works/pi-tui";
import { drawBox, text as drawText, type Frame, type Key } from "tui";
import { blitAnsiLines } from "../bridge/ansi-blit.ts";
import { tuiKeyToRawInput } from "../bridge/input-adapter.ts";
import { attachLiveTelemetryBridge } from "../bridge/live-parser.ts";
import { ShimTUI } from "../bridge/shim-tui.ts";
import { createSkinRegistry, SkinManager } from "../skins/registry.ts";
import { type AppStore, createAppStore } from "../state/store.ts";
import type {
  AppState,
  DrawerTab,
  MessageUsage,
  PaletteItem,
  Skin,
  SkinActions,
  SkinId,
} from "../state/types.ts";
import {
  type AutocompleteApplyOutcome,
  createAutocompleteController,
  DEMO_MODELS,
} from "./autocomplete.ts";
import { ComposerEditor } from "./composer-editor.ts";
import { createDemoDriver, type DemoDriver } from "./demo-driver.ts";
import { createPiKeybindings, type PituiKeybindingsManager } from "./keybindings.ts";
import { createExtensionUIContext, type ManagedExtensionUIContext } from "./ui-context.ts";

/** Options for bootstrapping `createPiRuntimeBridge`. */
export interface PiRuntimeBridgeOptions {
  cwd?: string;
  agentDir?: string;
  skin?: SkinId;
  demo?: boolean;
  /** Auto-start initial demo choreography when `demo: true` (default: true). */
  demoAutoStart?: boolean;
  /** Timer speed scale for demo mode (1 = real-time, smaller = faster for tests). */
  demoTimingScale?: number;
  continueSession?: boolean;
  resume?: string | boolean;
  session?: string;
  sessionId?: string;
  fork?: string;
  sessionDir?: string;
  name?: string;
  model?: string;
  provider?: string;
  apiKey?: string;
  thinking?: ThinkingLevel;
  models?: string[];
  noSession?: boolean;
  tools?: string[];
  excludeTools?: string[];
  noTools?: boolean;
  noBuiltinTools?: boolean;
  extensions?: string[];
  noExtensions?: boolean;
  noMcp?: boolean;
  skills?: string[];
  noSkills?: boolean;
  promptTemplates?: string[];
  noPromptTemplates?: boolean;
  themes?: string[];
  useTheme?: string;
  noThemes?: boolean;
  noContextFiles?: boolean;
  systemPrompt?: string;
  appendSystemPrompt?: string[];
  offline?: boolean;
  verbose?: boolean;
  projectTrustOverride?: boolean;
  fileArgs?: string[];
  messages?: string[];
  unknownFlags?: Map<string, boolean | string>;
  initialPrompt?: string;
  onRequestRender?: () => void;
  onQuit?: () => void;
  resolveSkin?: (id: SkinId) => Skin;
  /** Optional explicit user keybindings override (defaults to `<agentDir>/keybindings.json`). */
  userKeybindings?: Record<string, KeyId | KeyId[]>;
  /** Skip initializing the Pi SDK (useful for unit tests and offline demo runs). */
  skipRuntimeBoot?: boolean;
}

/** Running Pi + `vercel-labs/tui` bridge instance. */
export interface PiRuntimeBridge {
  readonly store: AppStore;
  readonly tui: ShimTUI;
  readonly ui: ManagedExtensionUIContext;
  readonly keybindings: PituiKeybindingsManager & PiKeybindingsManagerType;
  readonly actions: SkinActions;
  readonly skinManager: SkinManager;
  readonly demo: DemoDriver | null;
  readonly runtime: AgentSessionRuntime | null;
  readonly session: AgentSession | null;
  readonly eventBus: EventBusController;
  getActiveSkin(): Skin;
  render(frame: Frame): void;
  handleKey(key: Key): boolean;
  handleSessionEvent(event: AgentSessionEvent): void;
  dispose(): Promise<void>;
}

const VALID_DRAWER_TABS = new Set<DrawerTab>(["session", "tools", "context", "diff"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function detectGitBranch(cwd: string): string | undefined {
  try {
    const out = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    }).trim();
    return out.length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const block of content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("");
}

function extractToolResultText(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  if (isRecord(result)) {
    if ("content" in result) {
      const text = extractTextContent(result.content);
      if (text.length > 0) {
        return text;
      }
    }
    if (typeof result.output === "string") {
      return result.output;
    }
    try {
      return JSON.stringify(result);
    } catch {
      return String(result);
    }
  }
  return "";
}

function extractMessageUsage(message: unknown): MessageUsage | undefined {
  if (!isRecord(message) || !isRecord(message.usage)) {
    return undefined;
  }
  const u = message.usage;
  const costObj = isRecord(u.cost) ? u.cost : undefined;
  const cost = typeof costObj?.total === "number" ? costObj.total : 0;
  return {
    input: typeof u.input === "number" ? u.input : 0,
    output: typeof u.output === "number" ? u.output : 0,
    cacheRead: typeof u.cacheRead === "number" ? u.cacheRead : 0,
    cacheWrite: typeof u.cacheWrite === "number" ? u.cacheWrite : 0,
    cost,
  };
}

function expandTilde(input: string): string {
  if (input === "~") {
    return homedir();
  }
  if (input.startsWith("~/")) {
    return join(homedir(), input.slice(2));
  }
  return input;
}

function resolveCliResourcePaths(cwd: string, paths?: string[]): string[] | undefined {
  if (!paths || paths.length === 0) {
    return undefined;
  }
  return paths.map((value) => {
    if (value.startsWith(".") || value.startsWith("/") || value.startsWith("~")) {
      return resolve(cwd, expandTilde(value));
    }
    return value;
  });
}

async function resolveSessionPathArg(
  sessionArg: string,
  cwd: string,
  sessionDir?: string,
): Promise<string | undefined> {
  if (sessionArg.includes("/") || sessionArg.includes("\\") || sessionArg.endsWith(".jsonl")) {
    return resolve(cwd, expandTilde(sessionArg));
  }
  const exact = SessionManager.findById(cwd, sessionArg, sessionDir);
  if (exact) {
    return exact;
  }
  const localSessions = await SessionManager.list(cwd, sessionDir);
  const localMatch = localSessions.find((s) => s.id.startsWith(sessionArg));
  if (localMatch) {
    return localMatch.path;
  }
  const allSessions = await SessionManager.listAll(sessionDir);
  const globalMatch =
    allSessions.find((s) => s.id === sessionArg) ??
    allSessions.find((s) => s.id.startsWith(sessionArg));
  return globalMatch?.path;
}

async function openSessionManager(
  options: PiRuntimeBridgeOptions,
  cwd: string,
): Promise<SessionManager> {
  const sessionDir = options.sessionDir ? resolve(cwd, expandTilde(options.sessionDir)) : undefined;
  let manager: SessionManager;

  if (options.noSession) {
    manager = SessionManager.inMemory(
      cwd,
      options.sessionId !== undefined ? { id: options.sessionId } : undefined,
    );
  } else if (options.fork) {
    const sourcePath = await resolveSessionPathArg(options.fork, cwd, sessionDir);
    if (!sourcePath) {
      throw new Error(`No session found matching '${options.fork}'`);
    }
    manager = SessionManager.forkFrom(
      sourcePath,
      cwd,
      sessionDir,
      options.sessionId !== undefined ? { id: options.sessionId } : undefined,
    );
  } else if (options.session) {
    const resolvedPath = await resolveSessionPathArg(options.session, cwd, sessionDir);
    if (!resolvedPath) {
      throw new Error(`No session found matching '${options.session}'`);
    }
    manager = SessionManager.open(resolvedPath, sessionDir);
  } else if (typeof options.resume === "string" && options.resume.length > 0) {
    const byId = SessionManager.findById(cwd, options.resume, sessionDir);
    if (byId) {
      manager = SessionManager.open(byId, sessionDir);
    } else if (existsSync(options.resume)) {
      manager = SessionManager.open(options.resume, sessionDir);
    } else {
      manager = SessionManager.continueRecent(cwd, sessionDir);
    }
  } else if (options.continueSession || options.resume === true) {
    manager = SessionManager.continueRecent(cwd, sessionDir);
  } else if (options.sessionId) {
    const existing = SessionManager.findById(cwd, options.sessionId, sessionDir);
    manager = existing
      ? SessionManager.open(existing, sessionDir)
      : SessionManager.create(cwd, sessionDir, { id: options.sessionId });
  } else {
    manager = SessionManager.create(cwd, sessionDir);
  }

  if (options.name !== undefined) {
    const trimmedName = options.name.trim();
    if (trimmedName.length > 0) {
      manager.appendSessionInfo(trimmedName);
    }
  }

  return manager;
}

async function loadFileArguments(
  fileArgs: readonly string[],
  cwd: string,
): Promise<{ text: string; images: ImageContent[] }> {
  let text = "";
  const images: ImageContent[] = [];

  for (const fileArg of fileArgs) {
    const absolutePath = resolve(cwd, expandTilde(fileArg));
    const stats = await stat(absolutePath);
    if (stats.size === 0) {
      continue;
    }
    const mimeType = await detectSupportedImageMimeTypeFromFile(absolutePath);
    if (mimeType) {
      const content = await readFile(absolutePath);
      images.push({
        type: "image",
        mimeType,
        data: content.toString("base64"),
      });
      text += `<file name="${absolutePath}"></file>\n`;
    } else {
      const content = (await readFile(absolutePath, "utf-8")).replace(/^\uFEFF/, "");
      text += `<file name="${absolutePath}">\n${content}\n</file>\n`;
    }
  }

  return { text, images };
}

/**
 * Minimal functional fallback skin used until full Modern and Win95 skins are wired.
 */
export function createFallbackSkin(id: SkinId = "modern"): Skin {
  return {
    id,
    name: id === "win95" ? "Pi 95 (Fallback)" : "Modern (Fallback)",
    render({ frame, state }) {
      const { columns, rows } = frame.rect;
      if (columns < 10 || rows < 5) {
        return;
      }

      const header = ` pitui [${state.skin}] | ${state.modelId ?? "no-model"} | ${state.phase} | ${state.gitBranch ?? state.cwd} `;
      drawText(frame, 0, 0, header.slice(0, columns), { bold: true, inverse: true });

      const composerHeight = 3;
      const bodyHeight = Math.max(1, rows - 1 - composerHeight);

      // Render transcript tail
      const lines: string[] = [];
      for (const item of state.transcript) {
        if (item.kind === "user") {
          lines.push(`> ${item.text}`);
        } else if (item.kind === "assistant") {
          if (item.thinking.length > 0 && item.thinkingExpanded) {
            lines.push(`[thinking] ${item.thinking}`);
          }
          for (const line of item.text.split("\n")) {
            lines.push(line);
          }
        } else if (item.kind === "tool") {
          lines.push(
            `[tool:${item.tool.name}] ${item.tool.status} ${item.tool.argsSummary}`.trim(),
          );
        } else if (item.kind === "system") {
          lines.push(`[${item.level}] ${item.text}`);
        } else if (item.kind === "compaction") {
          lines.push(`[compaction] ${item.summary}`);
        }
      }

      const visibleLines = lines.slice(-bodyHeight);
      for (let i = 0; i < visibleLines.length; i++) {
        drawText(frame, 1, 1 + i, (visibleLines[i] ?? "").slice(0, Math.max(0, columns - 2)));
      }

      // Composer box
      const composerY = rows - composerHeight;
      drawBox(frame.cells, { x: 0, y: composerY, columns, rows: composerHeight });
      const promptLine = `> ${state.editorText}`;
      drawText(frame, 2, composerY + 1, promptLine.slice(0, Math.max(0, columns - 4)));

      // Active dialog modal
      if (state.dialog) {
        const boxW = Math.min(columns - 4, 60);
        const boxH = Math.min(rows - 4, 12);
        const boxX = Math.max(1, Math.floor((columns - boxW) / 2));
        const boxY = Math.max(1, Math.floor((rows - boxH) / 2));
        drawBox(frame.cells, { x: boxX, y: boxY, columns: boxW, rows: boxH });
        drawText(frame, boxX + 2, boxY + 1, state.dialog.title.slice(0, boxW - 4), { bold: true });
        if (state.dialog.kind === "confirm") {
          drawText(frame, boxX + 2, boxY + 3, state.dialog.message.slice(0, boxW - 4));
          drawText(frame, boxX + 2, boxY + 5, "[Enter: Confirm]  [Esc: Cancel]");
        } else if (state.dialog.kind === "select") {
          for (let i = 0; i < Math.min(state.dialog.options.length, boxH - 4); i++) {
            const prefix = i === state.dialog.selectedIndex ? "> " : "  ";
            drawText(
              frame,
              boxX + 2,
              boxY + 3 + i,
              `${prefix}${state.dialog.options[i] ?? ""}`.slice(0, boxW - 4),
              i === state.dialog.selectedIndex ? { inverse: true } : undefined,
            );
          }
        } else {
          drawText(frame, boxX + 2, boxY + 3, state.dialog.value.slice(0, boxW - 4));
        }
      }

      // Active bridged pi-tui overlays
      for (const overlay of state.overlays) {
        if (overlay.hidden) {
          continue;
        }
        const ovW = Math.min(columns - 4, 72);
        const ovH = Math.min(rows - 4, 18);
        const ovX = Math.max(1, Math.floor((columns - ovW) / 2));
        const ovY = Math.max(1, Math.floor((rows - ovH) / 2));
        drawBox(frame.cells, { x: ovX, y: ovY, columns: ovW, rows: ovH });
        const rendered = overlay.component.render(Math.max(1, ovW - 2));
        blitAnsiLines(
          frame,
          {
            x: ovX + 1,
            y: ovY + 1,
            columns: Math.max(1, ovW - 2),
            rows: Math.max(1, ovH - 2),
          },
          rendered,
        );
      }
    },

    handleKey(key, state, actions) {
      if (key.name === "enter" && !key.shift && !key.alt && !key.ctrl) {
        const text = state.editorText.trim();
        if (text.length > 0) {
          actions.setEditorText("");
          actions.submitPrompt(text);
        }
        return true;
      }
      if (key.name === "backspace") {
        actions.setEditorText(state.editorText.slice(0, -1));
        return true;
      }
      if (key.name === "char" && !key.ctrl && !key.alt) {
        const ch = key.text.length > 0 ? key.text : key.base === "space" ? " " : "";
        if (ch.length > 0) {
          actions.setEditorText(`${state.editorText}${ch}`);
          return true;
        }
      }
      return false;
    },
  };
}

/**
 * Create the Pi SDK runtime bridge wired to `AppStore`, `ShimTUI`, `ExtensionUIContext`,
 * slash commands, selector overlays, and keyboard shortcuts.
 */
export async function createPiRuntimeBridge(
  options: PiRuntimeBridgeOptions = {},
): Promise<PiRuntimeBridge> {
  const cwd = options.cwd ?? process.cwd();
  const agentDir = options.agentDir ?? getAgentDir();
  const initialSkinId: SkinId = options.skin ?? "modern";
  const demoMode = options.demo ?? false;

  const store = createAppStore({
    skin: initialSkinId,
    cwd,
    gitBranch: detectGitBranch(cwd),
    demoMode,
  });

  const requestRender = (): void => {
    options.onRequestRender?.();
  };

  store.subscribe(() => {
    requestRender();
  });

  const tui = new ShimTUI({
    columns: process.stdout.columns || 100,
    rows: process.stdout.rows || 32,
    onRequestRender: () => {
      requestRender();
    },
    onOverlayChange: (overlays) => {
      store.setOverlays(overlays);
    },
    onTitleChange: (title) => {
      store.setSessionInfo({ title });
    },
  });

  const keybindings = createPiKeybindings(agentDir, options.userKeybindings);
  const eventBus = createEventBus();
  const unsubLiveBridge = attachLiveTelemetryBridge(eventBus, store);

  let runtime: AgentSessionRuntime | null = null;
  let currentSession: AgentSession | null = null;
  let unsubSessionEvents: (() => void) | null = null;
  let activeBashToolId: string | null = null;
  let quitRequested = false;

  const autocomplete = createAutocompleteController(store, {
    cwd,
    demoMode,
    getSession: () => currentSession,
    getRuntime: () => runtime,
  });
  const composerEditor = new ComposerEditor();

  const ui = createExtensionUIContext({
    store,
    tui,
    keybindings,
    getAvailableProviderCount: () => {
      const models = runtime?.services.modelRuntime.getAvailableSnapshot() ?? [];
      return new Set(models.map((m) => m.provider)).size || 1;
    },
  });

  const skinManager = new SkinManager({
    initialSkin: initialSkinId,
    registry: createSkinRegistry(),
    resolveSkin: options.resolveSkin,
    initialState: store.getState(),
  });

  const demoDriver: DemoDriver | null = demoMode
    ? createDemoDriver({
        store,
        ui,
        autoStart: options.demoAutoStart ?? true,
        timingScale: options.demoTimingScale ?? 1,
      })
    : null;

  const mountSelectorOverlay = (
    component: Component & { dispose?(): void },
    overlayOptions?: Parameters<ShimTUI["showOverlay"]>[1],
  ): { handle: OverlayHandle; close: () => void } => {
    let closed = false;
    const handle = tui.showOverlay(component, {
      width: "80%",
      maxHeight: "80%",
      anchor: "center",
      ...overlayOptions,
    });
    const close = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      handle.hide();
      component.dispose?.();
      tui.requestRender();
    };
    return { handle, close };
  };

  const syncSessionMetadata = (session: AgentSession): void => {
    const model = session.model;
    store.setSessionInfo({
      sessionId: session.sessionId,
      sessionName: session.sessionName,
      cwd: session.sessionManager.getCwd(),
      gitBranch: detectGitBranch(session.sessionManager.getCwd()),
      modelId: model?.id,
      provider: model?.provider,
      thinkingLevel: session.thinkingLevel,
    });
    if (model?.contextWindow) {
      store.updateMetrics({ contextWindow: model.contextWindow });
    }
    const usage = session.getContextUsage();
    if (usage) {
      store.updateMetrics({
        contextTokens: usage.tokens ?? 0,
        contextWindow: usage.contextWindow,
        contextPercent: usage.percent ?? 0,
      });
    }
  };

  const hydrateTranscriptFromSession = (session: AgentSession): void => {
    const messages = session.messages;
    if (messages.length === 0) {
      return;
    }
    store.clearTranscript();
    for (const rawMsg of messages as readonly unknown[]) {
      if (!isRecord(rawMsg)) {
        continue;
      }
      if (rawMsg.role === "user") {
        const text = extractTextContent(rawMsg.content);
        if (text.length > 0) {
          store.addUserMessage(text);
        }
      } else if (rawMsg.role === "assistant") {
        const text = extractTextContent(rawMsg.content);
        if (text.length > 0) {
          store.startAssistantMessage({
            model: typeof rawMsg.model === "string" ? rawMsg.model : undefined,
            provider: typeof rawMsg.provider === "string" ? rawMsg.provider : undefined,
          });
          store.appendAssistantText(text);
          store.finishAssistantMessage({ usage: extractMessageUsage(rawMsg) });
        }
      }
    }
  };

  const handleSessionEvent = (event: AgentSessionEvent): void => {
    switch (event.type) {
      case "agent_start":
        store.setPhase("thinking");
        store.setWorkingMessage(undefined, true);
        break;

      case "agent_end":
        if (!event.willRetry) {
          store.setWorkingMessage(undefined, false);
          if (store.getState().activeTools.length === 0) {
            store.setPhase("idle");
          }
        }
        break;

      case "agent_settled": {
        store.setWorkingMessage(undefined, false);
        if (store.getState().activeTools.length === 0) {
          store.setPhase("idle");
        }
        if (currentSession) {
          const usage = currentSession.getContextUsage();
          if (usage) {
            store.updateMetrics({
              contextTokens: usage.tokens ?? 0,
              contextWindow: usage.contextWindow,
              contextPercent: usage.percent ?? 0,
            });
          }
        }
        break;
      }

      case "message_start": {
        const msg = event.message as unknown;
        if (isRecord(msg) && msg.role === "assistant") {
          store.startAssistantMessage({
            model: typeof msg.model === "string" ? msg.model : undefined,
            provider: typeof msg.provider === "string" ? msg.provider : undefined,
          });
        }
        break;
      }

      case "message_update": {
        const ame = event.assistantMessageEvent as AssistantMessageEvent;
        if (ame.type === "text_delta") {
          store.appendAssistantText(ame.delta);
        } else if (ame.type === "thinking_delta") {
          store.appendAssistantThinking(ame.delta);
        }
        break;
      }

      case "message_end": {
        const msg = event.message as unknown;
        if (isRecord(msg) && msg.role === "assistant") {
          const usage = extractMessageUsage(msg);
          store.finishAssistantMessage({ usage });
          if (typeof msg.errorMessage === "string" && msg.errorMessage.length > 0) {
            store.setError(msg.errorMessage);
          }
        }
        break;
      }

      case "tool_execution_start":
        store.startTool({
          id: event.toolCallId,
          name: event.toolName,
          args: isRecord(event.args) ? event.args : {},
        });
        break;

      case "tool_execution_update":
        store.updateTool(event.toolCallId, extractToolResultText(event.partialResult));
        break;

      case "tool_execution_end":
        store.finishTool(event.toolCallId, {
          output: extractToolResultText(event.result),
          isError: event.isError,
        });
        break;

      case "compaction_start":
        store.startCompaction({ reason: event.reason });
        break;

      case "compaction_end":
        store.finishCompaction(
          event.result?.summary ??
            (event.aborted ? "Compaction aborted" : (event.errorMessage ?? "Compaction complete")),
        );
        break;

      case "auto_retry_start":
        store.setRetry({
          active: true,
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          delayMs: event.delayMs,
          errorMessage: event.errorMessage,
          startedAt: Date.now(),
        });
        break;

      case "auto_retry_end":
        store.clearRetry();
        if (!event.success && event.finalError) {
          store.setError(event.finalError);
        }
        break;

      case "queue_update":
        store.setQueue({
          steering: [...event.steering],
          followUp: [...event.followUp],
        });
        break;

      case "session_info_changed":
        store.setSessionInfo({ sessionName: event.name });
        break;

      case "thinking_level_changed":
        store.setSessionInfo({ thinkingLevel: event.level });
        break;

      case "bash_execution_update":
        if (activeBashToolId) {
          const existing = store
            .getState()
            .activeTools.find((tool) => tool.id === activeBashToolId);
          store.updateTool(activeBashToolId, `${existing?.partialOutput ?? ""}${event.delta}`);
        }
        break;

      default:
        break;
    }
  };

  // Selector overlay launchers & Pi model/thinking actions
  const findExactModelMatch = (searchTerm: string) => {
    if (!currentSession || !runtime) {
      return undefined;
    }
    const candidates =
      currentSession.scopedModels.length > 0
        ? currentSession.scopedModels.map((entry) => entry.model)
        : runtime.services.modelRuntime.getAvailableSnapshot();
    const normalized = searchTerm.trim().toLowerCase();
    if (normalized.length === 0) {
      return undefined;
    }
    const slashIdx = normalized.indexOf("/");
    if (slashIdx > 0) {
      const provider = normalized.slice(0, slashIdx);
      const id = normalized.slice(slashIdx + 1);
      return candidates.find(
        (m) => m.provider.toLowerCase() === provider && m.id.toLowerCase() === id,
      );
    }
    return candidates.find((m) => m.id.toLowerCase() === normalized);
  };

  const openModelSelector = (initialSearch?: string): void => {
    if (!currentSession || !runtime) {
      if (demoMode) {
        const trimmed = initialSearch?.trim().toLowerCase() ?? "";
        if (trimmed.length > 0) {
          const exact = DEMO_MODELS.find(
            (m) =>
              `${m.provider}/${m.id}`.toLowerCase() === trimmed || m.id.toLowerCase() === trimmed,
          );
          if (exact) {
            store.setSessionInfo({ provider: exact.provider, modelId: exact.id });
            store.pushToast(`Model: ${exact.provider}/${exact.id}`, "success");
            return;
          }
        }
        const filtered = trimmed
          ? DEMO_MODELS.filter((m) =>
              `${m.provider}/${m.id} ${m.name}`.toLowerCase().includes(trimmed),
            )
          : DEMO_MODELS;
        const choices = (filtered.length > 0 ? filtered : DEMO_MODELS).map(
          (m) => `${m.provider}/${m.id} — ${m.name}`,
        );
        void ui.select("Select Model (Demo)", choices).then((selected) => {
          if (!selected) {
            return;
          }
          const ref = selected.split(" — ")[0] ?? "";
          const slashIdx = ref.indexOf("/");
          if (slashIdx > 0) {
            const provider = ref.slice(0, slashIdx);
            const id = ref.slice(slashIdx + 1);
            store.setSessionInfo({ provider, modelId: id });
            store.pushToast(`Model: ${provider}/${id}`, "success");
          }
        });
        return;
      }
      store.pushToast("No active Pi session for /model", "warning");
      return;
    }

    const session = currentSession;
    if (initialSearch && initialSearch.trim().length > 0) {
      const exact = findExactModelMatch(initialSearch);
      if (exact) {
        void session
          .setModel(exact)
          .then(() => {
            syncSessionMetadata(session);
            store.pushToast(`Model: ${exact.provider}/${exact.id}`, "success");
          })
          .catch((error: unknown) => {
            store.pushToast(`Failed to switch model: ${String(error)}`, "error");
          });
        return;
      }
    }

    const settings = runtime.services.settingsManager;
    const defaultProvider = settings.getDefaultProvider();
    const defaultModelId = settings.getDefaultModel();
    const defaultRef =
      defaultProvider && defaultModelId
        ? { provider: defaultProvider, id: defaultModelId }
        : undefined;

    let closeOverlay: () => void = () => {};
    const selector = new ModelSelectorComponent(
      tui,
      session.model,
      runtime.services.modelRuntime,
      session.scopedModels,
      (model) => {
        closeOverlay();
        void session
          .setModel(model)
          .then(() => {
            syncSessionMetadata(session);
            store.pushToast(`Model: ${model.provider}/${model.id}`, "success");
          })
          .catch((error: unknown) => {
            store.pushToast(`Failed to switch model: ${String(error)}`, "error");
          });
      },
      () => closeOverlay(),
      initialSearch,
      (model) => {
        closeOverlay();
        void session
          .setModel(model, { persist: true })
          .then(() => {
            syncSessionMetadata(session);
            store.pushToast(`Default model: ${model.provider}/${model.id}`, "success");
          })
          .catch((error: unknown) => {
            store.pushToast(`Failed to persist model: ${String(error)}`, "error");
          });
      },
      defaultRef,
    );
    const mounted = mountSelectorOverlay(selector);
    closeOverlay = mounted.close;
  };

  const cycleModel = (direction: "forward" | "backward"): void => {
    if (!currentSession) {
      if (demoMode) {
        const cur = store.getState().modelId;
        const idx = Math.max(
          0,
          DEMO_MODELS.findIndex((m) => m.id === cur),
        );
        const delta = direction === "forward" ? 1 : -1;
        const next = DEMO_MODELS[(idx + delta + DEMO_MODELS.length) % DEMO_MODELS.length];
        if (next) {
          store.setSessionInfo({ provider: next.provider, modelId: next.id });
          store.pushToast(`Switched to ${next.provider}/${next.id}`, "info");
        }
      }
      return;
    }
    const session = currentSession;
    void session
      .cycleModel(direction)
      .then((result) => {
        if (!result) {
          const msg =
            session.scopedModels.length > 0
              ? "Only one model in scope"
              : "Only one model available";
          store.pushToast(msg, "info");
          return;
        }
        syncSessionMetadata(session);
        const thinkingStr =
          result.model.reasoning && result.thinkingLevel !== "off"
            ? ` (thinking: ${result.thinkingLevel})`
            : "";
        store.pushToast(
          `Switched to ${result.model.name || result.model.id}${thinkingStr}`,
          "success",
        );
      })
      .catch((error: unknown) => {
        store.pushToast(`Failed to cycle model: ${String(error)}`, "error");
      });
  };

  const cycleThinkingLevel = (): void => {
    if (!currentSession) {
      if (demoMode) {
        const levels = ["off", "low", "medium", "high", "max"] as const;
        const idx = Math.max(
          0,
          levels.indexOf(store.getState().thinkingLevel as (typeof levels)[number]),
        );
        const next = levels[(idx + 1) % levels.length] ?? "high";
        store.setSessionInfo({ thinkingLevel: next });
        store.pushToast(`Thinking level: ${next}`, "info");
      }
      return;
    }
    const nextLevel = currentSession.cycleThinkingLevel();
    if (nextLevel === undefined) {
      store.pushToast("Current model does not support thinking", "info");
      return;
    }
    syncSessionMetadata(currentSession);
    store.pushToast(`Thinking level: ${nextLevel}`, "info");
  };

  const openRenameDialog = (initialName?: string): void => {
    if (!currentSession) {
      store.pushToast("No active Pi session for /name", "warning");
      return;
    }
    const session = currentSession;
    if (initialName && initialName.trim().length > 0) {
      const trimmed = initialName.trim();
      session.setSessionName(trimmed);
      store.setSessionInfo({ sessionName: trimmed });
      store.pushToast(`Session renamed: ${trimmed}`, "success");
      return;
    }
    void ui.input("Rename Session", session.sessionName ?? "Session name").then((value) => {
      const trimmed = value?.trim();
      if (!trimmed) {
        return;
      }
      session.setSessionName(trimmed);
      store.setSessionInfo({ sessionName: trimmed });
      store.pushToast(`Session renamed: ${trimmed}`, "success");
    });
  };

  const openThinkingSelector = (): void => {
    if (!currentSession) {
      store.pushToast("No active Pi session for /thinking", "warning");
      return;
    }
    const session = currentSession;
    const available = session.getAvailableThinkingLevels();
    let closeOverlay: () => void = () => {};
    const selector = new ThinkingSelectorComponent(
      session.thinkingLevel,
      available,
      (level) => {
        closeOverlay();
        session.setThinkingLevel(level);
        syncSessionMetadata(session);
        store.pushToast(`Thinking level: ${level}`, "info");
      },
      () => closeOverlay(),
      (level) => {
        closeOverlay();
        session.setThinkingLevel(level, { persist: true });
        syncSessionMetadata(session);
        store.pushToast(`Default thinking level: ${level}`, "success");
      },
      session.settingsManager.getDefaultThinkingLevel(),
    );
    const mounted = mountSelectorOverlay(selector);
    closeOverlay = mounted.close;
  };

  const openThemeSelector = (): void => {
    const currentName = ui.theme.name ?? "dark";
    let closeOverlay: () => void = () => {};
    const selector = new ThemeSelectorComponent(
      currentName,
      (themeName) => {
        closeOverlay();
        const result = ui.setTheme(themeName);
        if (result.success) {
          store.pushToast(`Theme: ${themeName}`, "success");
        } else {
          store.pushToast(result.error ?? `Failed to set theme ${themeName}`, "error");
        }
      },
      () => {
        ui.setTheme(currentName);
        closeOverlay();
      },
      (previewName) => {
        ui.setTheme(previewName);
      },
    );
    const mounted = mountSelectorOverlay(selector);
    closeOverlay = mounted.close;
  };

  const openSessionSelector = (): void => {
    if (!currentSession || !runtime) {
      if (demoMode) {
        const demoSessions = [
          "Refactor animation scheduler (today, 14 turns)",
          "Add Win95 Explorer & Clippy menu (yesterday, 9 turns)",
          "Optimize Bayer dissolve shader (2 days ago, 6 turns)",
        ];
        void ui.select("Resume Session (Demo)", demoSessions).then((selected) => {
          if (!selected) {
            return;
          }
          store.setSessionInfo({ sessionName: selected.split(" (")[0] });
          store.pushToast(`Resumed: ${selected.split(" (")[0]}`, "success");
        });
        return;
      }
      store.pushToast("No active Pi session for /resume", "warning");
      return;
    }
    const activeRuntime = runtime;
    const session = currentSession;
    const sessionCwd = session.sessionManager.getCwd();
    let closeOverlay: () => void = () => {};
    const selector = new SessionSelectorComponent(
      (onProgress) => SessionManager.list(sessionCwd, undefined, onProgress),
      (onProgress) => SessionManager.listAll(onProgress),
      (sessionPath) => {
        closeOverlay();
        void activeRuntime
          .switchSession(sessionPath)
          .then((res) => {
            if (!res.cancelled) {
              store.pushToast("Switched session", "success");
            }
          })
          .catch((error: unknown) => {
            store.pushToast(`Failed to switch session: ${String(error)}`, "error");
          });
      },
      () => closeOverlay(),
      () => {
        closeOverlay();
        actions.quit();
      },
      () => tui.requestRender(),
      { keybindings },
      session.sessionFile,
    );
    const mounted = mountSelectorOverlay(selector);
    closeOverlay = mounted.close;
  };

  const openTreeSelector = (): void => {
    if (!currentSession) {
      store.pushToast("No active Pi session for /tree", "warning");
      return;
    }
    const session = currentSession;
    const tree = session.sessionManager.getTree();
    let closeOverlay: () => void = () => {};
    const selector = new TreeSelectorComponent(
      tree,
      session.sessionManager.getLeafId(),
      tui.terminal.rows,
      (entryId) => {
        closeOverlay();
        void session
          .navigateTree(entryId)
          .then((res) => {
            if (!res.cancelled) {
              if (res.editorText) {
                actions.setEditorText(res.editorText);
              }
              hydrateTranscriptFromSession(session);
              store.pushToast("Navigated session tree", "success");
            }
          })
          .catch((error: unknown) => {
            store.pushToast(`Tree navigation failed: ${String(error)}`, "error");
          });
      },
      () => closeOverlay(),
      (entryId, label) => {
        session.sessionManager.appendLabelChange(entryId, label);
      },
    );
    const mounted = mountSelectorOverlay(selector);
    closeOverlay = mounted.close;
  };

  const openSettingsSelector = (): void => {
    if (!currentSession || !runtime) {
      store.pushToast("No active Pi session for /settings", "warning");
      return;
    }
    const session = currentSession;
    const sm = session.settingsManager;
    const availableModels = runtime.services.modelRuntime.getAvailableSnapshot();
    const defaultProvider = sm.getDefaultProvider();
    const defaultModel = sm.getDefaultModel();
    const config: SettingsConfig = {
      autoCompact: sm.getCompactionEnabled(),
      defaultModel:
        defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "(none)",
      currentModel: session.model,
      availableDefaultModels: availableModels,
      showImages: sm.getShowImages(),
      imageWidthCells: sm.getImageWidthCells(),
      autoResizeImages: sm.getImageAutoResize(),
      blockImages: sm.getBlockImages(),
      enableSkillCommands: sm.getEnableSkillCommands(),
      steeringMode: sm.getSteeringMode(),
      followUpMode: sm.getFollowUpMode(),
      transport: sm.getTransport(),
      sessionShareDestination: sm.getSessionShareDestination(),
      httpIdleTimeoutMs: sm.getHttpIdleTimeoutMs(),
      cacheWarmingMode: sm.getCacheWarmingMode(),
      thinkingLevel: session.thinkingLevel,
      availableThinkingLevels: session.getAvailableThinkingLevels(),
      modelThinkingLevels: sm.getAllModelThinkingLevels(),
      currentTheme: ui.theme.name ?? "dark",
      terminalTheme: ui.theme.appearance,
      availableThemes: ui.getAllThemes().map((entry) => entry.name),
      hideThinkingBlock: sm.getHideThinkingBlock(),
      mermaidRenderingMode: sm.getMermaidRenderingMode(),
      collapseChangelog: sm.getCollapseChangelog(),
      doubleEscapeAction: sm.getDoubleEscapeAction(),
      treeFilterMode: sm.getTreeFilterMode(),
      showHardwareCursor: sm.getShowHardwareCursor(),
      editorPaddingX: sm.getEditorPaddingX(),
      outputPad: sm.getOutputPad(),
      autocompleteMaxVisible: sm.getAutocompleteMaxVisible(),
      quietStartup: sm.getQuietStartup(),
      defaultProjectTrust: sm.getDefaultProjectTrust(),
      clearOnShrink: sm.getClearOnShrink(),
      showTerminalProgress: sm.getShowTerminalProgress(),
      tuiMode: sm.getTuiMode(),
      fullscreenExitOutput: sm.getFullscreenExitOutput(),
      fullscreenScrollbar: sm.getFullscreenScrollbar(),
      fullscreenCopyOnSelect: sm.getFullscreenCopyOnSelect(),
      fullscreenWheelScrollLines: sm.getFullscreenWheelScrollLines(),
      warnings: sm.getWarnings(),
      notices: sm.getNotices(),
    };

    let closeOverlay: () => void = () => {};
    const callbacks: SettingsCallbacks = {
      onAutoCompactChange: (v) => session.setAutoCompactionEnabled(v),
      onShowImagesChange: (v) => sm.setShowImages(v),
      onImageWidthCellsChange: (v) => sm.setImageWidthCells(v),
      onAutoResizeImagesChange: (v) => sm.setImageAutoResize(v),
      onBlockImagesChange: (v) => sm.setBlockImages(v),
      onEnableSkillCommandsChange: (v) => sm.setEnableSkillCommands(v),
      onSteeringModeChange: (v) => session.setSteeringMode(v),
      onFollowUpModeChange: (v) => session.setFollowUpMode(v),
      onTransportChange: (v) => sm.setTransport(v),
      onSessionShareDestinationChange: (v) => sm.setSessionShareDestination(v),
      onHttpIdleTimeoutMsChange: (v) => sm.setHttpIdleTimeoutMs(v),
      onCacheWarmingModeChange: (v) => session.setCacheWarmingMode(v),
      onModelThinkingLevelChange: (p, m, l) => sm.setModelThinkingLevel(p, m, l),
      onModelThinkingLevelRemove: (p, m) => sm.removeModelThinkingLevel(p, m),
      onThemeChange: (t) => {
        sm.setTheme(t);
        ui.setTheme(t);
      },
      onThemePreview: (t) => {
        ui.setTheme(t);
      },
      onHideThinkingBlockChange: (v) => sm.setHideThinkingBlock(v),
      onMermaidRenderingModeChange: (v) => sm.setMermaidRenderingMode(v),
      onCollapseChangelogChange: (v) => sm.setCollapseChangelog(v),
      onDoubleEscapeActionChange: (v) => sm.setDoubleEscapeAction(v),
      onTreeFilterModeChange: (v) => sm.setTreeFilterMode(v),
      onShowHardwareCursorChange: (v) => sm.setShowHardwareCursor(v),
      onEditorPaddingXChange: (v) => sm.setEditorPaddingX(v),
      onOutputPadChange: (v) => sm.setOutputPad(v),
      onAutocompleteMaxVisibleChange: (v) => sm.setAutocompleteMaxVisible(v),
      onQuietStartupChange: (v) => sm.setQuietStartup(v),
      onDefaultProjectTrustChange: (v) => sm.setDefaultProjectTrust(v),
      onClearOnShrinkChange: (v) => sm.setClearOnShrink(v),
      onShowTerminalProgressChange: (v) => sm.setShowTerminalProgress(v),
      onTuiModeChange: (v) => sm.setTuiMode(v),
      onFullscreenExitOutputChange: (v) => sm.setFullscreenExitOutput(v),
      onFullscreenScrollbarChange: (v) => sm.setFullscreenScrollbar(v),
      onFullscreenCopyOnSelectChange: (v) => sm.setFullscreenCopyOnSelect(v),
      onFullscreenWheelScrollLinesChange: (v) => sm.setFullscreenWheelScrollLines(v),
      onWarningsChange: (v) => sm.setWarnings(v),
      onNoticeChange: (k, v) => sm.setNotice(k, v),
      onCancel: () => closeOverlay(),
    };

    const selector = new SettingsSelectorComponent(config, callbacks);
    const mounted = mountSelectorOverlay(selector);
    closeOverlay = mounted.close;
  };

  const openLoginSelector = (): void => {
    if (!runtime) {
      store.pushToast("No active Pi runtime for /login", "warning");
      return;
    }
    const modelRuntime = runtime.services.modelRuntime;
    const providers = modelRuntime.getProviders().map((provider) => ({
      id: provider.id,
      name: provider.name ?? provider.id,
      authType: "oauth" as const,
    }));

    let closeSelector: () => void = () => {};
    const selector = new OAuthSelectorComponent(
      "login",
      providers,
      (providerId) => {
        closeSelector();
        let closeDialog: () => void = () => {};
        const loginDialog = new LoginDialogComponent(tui, providerId, (success, message) => {
          closeDialog();
          store.pushToast(
            message ?? (success ? `Logged in to ${providerId}` : "Login cancelled"),
            success ? "success" : "warning",
          );
        });
        const mountedDialog = mountSelectorOverlay(loginDialog);
        closeDialog = mountedDialog.close;
        loginDialog.showWaiting(`Authenticating with ${providerId}...`);
      },
      () => closeSelector(),
      undefined,
      tui,
    );
    const mounted = mountSelectorOverlay(selector);
    closeSelector = mounted.close;
  };

  const buildPaletteItems = (): PaletteItem[] => {
    const items: PaletteItem[] = [
      {
        id: "cmd-skin",
        label: "Switch Skin (Modern / Pi 95)",
        category: "View",
        shortcut: "Alt+S",
        action: () => actions.switchSkin(store.getState().skin === "modern" ? "win95" : "modern"),
      },
      {
        id: "cmd-live",
        label: "Toggle Live Voice (pi-live)",
        category: "Voice",
        shortcut: "Ctrl+L",
        action: () => {
          if (store.getState().live.active) {
            actions.stopLive?.();
          } else {
            actions.startLive?.();
          }
        },
      },
      {
        id: "cmd-clippy",
        label: "Toggle Clippy",
        category: "View",
        shortcut: "/clippy",
        action: () => actions.toggleClippy?.(),
      },
      {
        id: "cmd-model",
        label: "Select Model",
        category: "Session",
        shortcut: "/model",
        action: () => openModelSelector(),
      },
      {
        id: "cmd-thinking",
        label: "Select Thinking Level",
        category: "Session",
        shortcut: "/thinking",
        action: () => openThinkingSelector(),
      },
      {
        id: "cmd-resume",
        label: "Resume Session",
        category: "Session",
        shortcut: "/resume",
        action: () => openSessionSelector(),
      },
      {
        id: "cmd-tree",
        label: "Session Tree",
        category: "Session",
        shortcut: "/tree",
        action: () => openTreeSelector(),
      },
      {
        id: "cmd-compact",
        label: "Compact Context",
        category: "Session",
        shortcut: "/compact",
        action: () => actions.executeCommand("/compact"),
      },
      {
        id: "cmd-settings",
        label: "Settings",
        category: "Config",
        shortcut: "/settings",
        action: () => openSettingsSelector(),
      },
      {
        id: "cmd-new",
        label: "New Session",
        category: "Session",
        shortcut: "/new",
        action: () => actions.executeCommand("/new"),
      },
      {
        id: "cmd-drawer",
        label: "Toggle Inspector Drawer",
        category: "View",
        shortcut: "Alt+I",
        action: () => actions.toggleDrawer(),
      },
      {
        id: "cmd-tools",
        label: "Toggle Tool Output Expansion",
        category: "View",
        shortcut: "Ctrl+O",
        action: () => actions.toggleToolsExpanded(),
      },
      {
        id: "cmd-help",
        label: "Help & Shortcuts",
        category: "App",
        shortcut: "/help",
        action: () => actions.executeCommand("/help"),
      },
    ];

    if (demoDriver) {
      items.push(
        {
          id: "demo-confirm",
          label: "Demo: Confirmation Dialog + Clippy",
          category: "Demo",
          shortcut: "/confirm",
          action: () => actions.executeCommand("/confirm"),
        },
        {
          id: "demo-error",
          label: "Demo: Error Shake + Retry Toast",
          category: "Demo",
          shortcut: "/error",
          action: () => actions.executeCommand("/error"),
        },
        {
          id: "demo-tour",
          label: "Demo: Replay Showcase Tour",
          category: "Demo",
          shortcut: "/demo tour",
          action: () => actions.executeCommand("/demo tour"),
        },
      );
    }

    items.push({
      id: "cmd-quit",
      label: "Quit pitui",
      category: "App",
      shortcut: "/quit",
      action: () => actions.quit(),
    });

    if (currentSession) {
      const extCommands = currentSession.extensionRunner.getRegisteredCommands?.() ?? [];
      for (const cmd of extCommands) {
        items.push({
          id: `ext-cmd-${cmd.name}`,
          label: `/${cmd.name}`,
          description: cmd.description,
          category: "Extension",
          action: () => actions.executeCommand(`/${cmd.name}`),
        });
      }
    }

    return items;
  };

  const executeSlashCommand = (rawCommand: string): void => {
    const trimmed = rawCommand.trim();
    if (!trimmed.startsWith("/")) {
      actions.submitPrompt(trimmed);
      return;
    }

    if (demoDriver?.handleCommand(trimmed)) {
      return;
    }

    const spaceIdx = trimmed.indexOf(" ");
    const cmdName = (spaceIdx >= 0 ? trimmed.slice(1, spaceIdx) : trimmed.slice(1)).toLowerCase();
    const cmdArg = spaceIdx >= 0 ? trimmed.slice(spaceIdx + 1).trim() : "";

    switch (cmdName) {
      case "skin": {
        const target: SkinId =
          cmdArg === "modern" || cmdArg === "win95"
            ? cmdArg
            : store.getState().skin === "modern"
              ? "win95"
              : "modern";
        actions.switchSkin(target);
        return;
      }

      case "clippy":
        actions.toggleClippy?.();
        return;

      case "drawer": {
        const tab = VALID_DRAWER_TABS.has(cmdArg as DrawerTab) ? (cmdArg as DrawerTab) : undefined;
        actions.toggleDrawer(tab);
        return;
      }

      case "palette":
        actions.openPalette(cmdArg);
        return;

      case "model":
        openModelSelector(cmdArg || undefined);
        return;

      case "thinking": {
        if (cmdArg && currentSession) {
          const available = currentSession.getAvailableThinkingLevels();
          const match = available.find((lvl) => lvl.toLowerCase() === cmdArg.toLowerCase());
          if (match) {
            currentSession.setThinkingLevel(match);
            syncSessionMetadata(currentSession);
            store.pushToast(`Thinking level: ${match}`, "info");
            return;
          }
        }
        openThinkingSelector();
        return;
      }

      case "name":
        openRenameDialog(cmdArg || undefined);
        return;

      case "reload": {
        if (!currentSession) {
          store.pushToast("No active Pi session for /reload", "warning");
          return;
        }
        void currentSession
          .reload()
          .then(() => {
            autocomplete.rebuildProvider();
            store.pushToast("Reloaded extensions, skills, prompts, and themes", "success");
          })
          .catch((error: unknown) => {
            store.pushToast(`Reload failed: ${String(error)}`, "error");
          });
        return;
      }

      case "theme":
        openThemeSelector();
        return;

      case "resume":
        openSessionSelector();
        return;

      case "tree":
        openTreeSelector();
        return;

      case "settings":
        openSettingsSelector();
        return;

      case "login":
        openLoginSelector();
        return;

      case "compact": {
        if (!currentSession) {
          store.pushToast("No active Pi session for /compact", "warning");
          return;
        }
        void currentSession.compact(cmdArg || undefined).catch((error: unknown) => {
          store.pushToast(`Compaction failed: ${String(error)}`, "error");
        });
        return;
      }

      case "new": {
        if (!runtime) {
          store.clearTranscript();
          store.pushToast("Started new local session", "info");
          return;
        }
        void runtime
          .newSession()
          .then((res) => {
            if (!res.cancelled) {
              store.clearTranscript();
              store.pushToast("Started new session", "success");
            }
          })
          .catch((error: unknown) => {
            store.pushToast(`Failed to start new session: ${String(error)}`, "error");
          });
        return;
      }

      case "fork": {
        if (!currentSession || !runtime) {
          store.pushToast("No active Pi session for /fork", "warning");
          return;
        }
        const activeRuntime = runtime;
        const candidates = currentSession.getUserMessagesForForking();
        if (candidates.length === 0) {
          store.pushToast("No user messages available to fork", "warning");
          return;
        }
        const labels = candidates.map((entry, idx) => `${idx + 1}. ${entry.text.slice(0, 64)}`);
        void ui.select("Fork from message", labels).then((selected) => {
          if (!selected) {
            return;
          }
          const idx = labels.indexOf(selected);
          const target = candidates[idx];
          if (!target) {
            return;
          }
          void activeRuntime
            .fork(target.entryId)
            .then((res) => {
              if (!res.cancelled) {
                store.pushToast("Forked session", "success");
              }
            })
            .catch((error: unknown) => {
              store.pushToast(`Fork failed: ${String(error)}`, "error");
            });
        });
        return;
      }

      case "help": {
        store.addSystemMessage(
          [
            "Commands: /skin [modern|win95], /live, /clippy, /drawer [session|tools|context|diff],",
            "/palette, /model, /thinking, /theme, /resume, /tree, /settings, /compact, /new, /fork,",
            "/login, /help, /quit, !bash.",
            ...(demoDriver ? ["Demo: /confirm, /error, /demo tour."] : []),
            "Shortcuts: Ctrl+K palette, Alt+S skin, Ctrl+L live voice, Ctrl+O tools, Shift+Tab thinking, Pi keybindings.json (e.g. Alt+P model), Esc abort.",
          ].join(" "),
          "info",
        );
        return;
      }

      case "quit":
      case "exit":
        actions.quit();
        return;

      default: {
        // Forward unknown slash commands to Pi session so extension commands, skills, & templates run.
        if (!currentSession) {
          store.pushToast(`Unknown command: /${cmdName}`, "warning");
          return;
        }
        void currentSession.prompt(trimmed).catch((error: unknown) => {
          store.pushToast(`Command failed: ${String(error)}`, "error");
        });
      }
    }
  };

  const executeBashCommand = (rawInput: string): void => {
    const excludeFromContext = rawInput.startsWith("!!");
    const command = rawInput.slice(excludeFromContext ? 2 : 1).trim();
    if (command.length === 0) {
      return;
    }
    if (!currentSession) {
      store.pushToast("No active Pi session for !bash", "warning");
      return;
    }
    const toolId = `bash-${Date.now()}`;
    activeBashToolId = toolId;
    store.startTool({ id: toolId, name: "bash", args: { command } });

    let accumulated = "";
    void currentSession
      .executeBash(
        command,
        (chunk) => {
          accumulated += chunk;
          store.updateTool(toolId, accumulated);
        },
        { excludeFromContext, id: toolId },
      )
      .then((result) => {
        activeBashToolId = null;
        store.finishTool(toolId, {
          output: result.output || accumulated,
          isError: (result.exitCode ?? 0) !== 0,
        });
      })
      .catch((error: unknown) => {
        activeBashToolId = null;
        store.finishTool(toolId, {
          output: String(error),
          isError: true,
        });
      });
  };

  const triggerExtensionShortcut = (rawInput: string): boolean => {
    if (!currentSession) {
      return false;
    }
    const shortcuts = currentSession.extensionRunner.getShortcuts(keybindings.getEffectiveConfig());
    for (const [shortcutKey, shortcut] of shortcuts) {
      if (matchesKey(rawInput, shortcutKey)) {
        const ctx = currentSession.extensionRunner.createContext();
        void Promise.resolve(shortcut.handler(ctx)).catch((error: unknown) => {
          store.pushToast(`Shortcut error: ${String(error)}`, "error");
        });
        return true;
      }
    }
    return false;
  };

  const actions: SkinActions = {
    submitPrompt(text) {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return;
      }
      if (trimmed.startsWith("/")) {
        executeSlashCommand(trimmed);
        return;
      }
      if (trimmed.startsWith("!")) {
        executeBashCommand(trimmed);
        return;
      }

      if (demoDriver) {
        demoDriver.handlePrompt(trimmed);
        return;
      }

      store.addUserMessage(trimmed);
      if (!currentSession) {
        return;
      }

      const streamingBehavior = currentSession.isStreaming ? "steer" : undefined;
      void currentSession.prompt(trimmed, { streamingBehavior }).catch((error: unknown) => {
        store.setError(error instanceof Error ? error.message : String(error));
        store.pushToast(error instanceof Error ? error.message : String(error), "error");
      });
    },

    abort() {
      if (demoDriver) {
        demoDriver.abort();
      }
      if (currentSession) {
        if (currentSession.isBashRunning) {
          currentSession.abortBash();
        }
        if (currentSession.isCompacting) {
          currentSession.abortCompaction();
        }
        if (currentSession.isRetrying) {
          currentSession.abortRetry();
        }
        void currentSession.abort();
      }
      if (store.getState().phase !== "idle") {
        store.setPhase("idle");
        store.setWorkingMessage(undefined, false);
      }
    },

    switchSkin(skinId) {
      if (store.getState().skin === skinId) {
        return;
      }
      store.setSkin(skinId);
      const nextSkin = skinManager.switchTo(skinId, store.getState());
      store.pushToast(`Switched skin to ${nextSkin.name}`, "info", 2200);
      requestRender();
    },

    toggleDrawer(tab) {
      store.toggleDrawer(tab);
    },

    openPalette(initialQuery = "") {
      store.openPalette(buildPaletteItems(), initialQuery);
    },

    closePalette() {
      store.closePalette();
    },

    executeCommand(command) {
      executeSlashCommand(command);
    },

    toggleToolsExpanded() {
      store.setToolsExpanded(!store.getState().toolsExpanded);
    },

    toggleToolExpanded(toolId) {
      store.toggleToolExpanded(toolId);
    },

    toggleThinkingExpanded(itemId) {
      store.toggleThinkingExpanded(itemId);
    },

    setEditorText(text, cursor) {
      store.setEditorText(text, cursor);
      autocomplete.onEditorTextChange(text);
    },

    editComposerKey(key) {
      const st = store.getState();
      const result = composerEditor.handleKey(key, st.editorText, st.editorCursor);
      if (!result.handled) {
        return false;
      }
      if (result.submitted) {
        actions.setEditorText("", 0);
        if (result.submitted.startsWith("/")) {
          actions.executeCommand(result.submitted);
        } else {
          actions.submitPrompt(result.submitted);
        }
        return true;
      }
      if (result.textChanged) {
        actions.setEditorText(result.text, result.cursor);
      } else if (result.cursorChanged) {
        store.setEditorCursor(result.cursor);
      }
      return true;
    },

    selectAutocomplete(index) {
      applyAutocompleteOutcome(autocomplete.selectIndex(index, store.getState().editorText));
    },

    resolveDialog(value) {
      ui.resolveDialog(value);
    },

    dismissToast(id) {
      store.dismissToast(id);
    },

    toggleLiveMute() {
      const state = store.getState();
      if (!state.live.active) {
        return;
      }
      if (!demoDriver && state.customEditor) {
        tui.dispatchInput(" ");
        ui.syncCustomEditorTelemetry();
        return;
      }
      store.updateLiveState({
        muted: !state.live.muted,
        phase: !state.live.muted ? "muted" : "listening",
      });
    },

    stopLive() {
      if (demoDriver) {
        demoDriver.stopLive();
        return;
      }
      if (store.getState().live.active) {
        if (!triggerExtensionShortcut("\x0c")) {
          store.updateLiveState({ active: false });
        }
      }
    },

    startLive() {
      if (demoDriver) {
        demoDriver.startLive();
        return;
      }
      if (!triggerExtensionShortcut("\x0c")) {
        actions.executeCommand("/live");
      }
    },

    toggleClippy() {
      const visible = !store.getState().clippyVisible;
      store.setClippy({ visible });
      store.pushToast(visible ? "Clippy enabled" : "Clippy hidden", "info", 2000);
    },

    forwardInputToPi(rawInput) {
      tui.dispatchInput(rawInput);
      ui.syncCustomEditorTelemetry();
    },

    forwardMouseToPi(event, component) {
      tui.dispatchMouse(event, component);
    },

    quit() {
      if (quitRequested) {
        return;
      }
      quitRequested = true;
      options.onQuit?.();
    },
  };

  const applyAutocompleteOutcome = (outcome: AutocompleteApplyOutcome): void => {
    if (outcome.kind === "none") {
      return;
    }
    if (outcome.kind === "submit" && outcome.nextText) {
      ui.setEditorText("");
      actions.executeCommand(outcome.nextText);
      return;
    }
    if (outcome.kind === "applied" && outcome.nextText !== undefined) {
      ui.setEditorText(outcome.nextText);
    }
  };

  const handleDialogKey = (key: Key, state: Readonly<AppState>): boolean => {
    const dialog = state.dialog;
    if (!dialog) {
      return false;
    }
    const rawInput = tuiKeyToRawInput(key);
    if (key.name === "escape" || (rawInput && keybindings.matches(rawInput, "tui.select.cancel"))) {
      actions.resolveDialog(dialog.kind === "confirm" ? false : undefined);
      return true;
    }

    if (dialog.kind === "confirm") {
      if (key.name === "enter") {
        actions.resolveDialog(dialog.selectedButton === "confirm");
        return true;
      }
      if (key.name === "left" || key.name === "right" || key.name === "tab") {
        store.setDialog({
          ...dialog,
          selectedButton: dialog.selectedButton === "confirm" ? "cancel" : "confirm",
        });
        return true;
      }
      if (key.name === "char" && key.base.toLowerCase() === "y") {
        actions.resolveDialog(true);
        return true;
      }
      if (key.name === "char" && key.base.toLowerCase() === "n") {
        actions.resolveDialog(false);
        return true;
      }
      return true;
    }

    if (dialog.kind === "select") {
      if (key.name === "up" || (rawInput && keybindings.matches(rawInput, "tui.select.up"))) {
        const next = Math.max(0, dialog.selectedIndex - 1);
        store.setDialog({ ...dialog, selectedIndex: next });
        return true;
      }
      if (key.name === "down" || (rawInput && keybindings.matches(rawInput, "tui.select.down"))) {
        const next = Math.min(Math.max(0, dialog.options.length - 1), dialog.selectedIndex + 1);
        store.setDialog({ ...dialog, selectedIndex: next });
        return true;
      }
      if (key.name === "enter") {
        actions.resolveDialog(dialog.options[dialog.selectedIndex]);
        return true;
      }
      return true;
    }

    // input / editor
    if (key.name === "enter" && (dialog.kind === "input" || key.ctrl)) {
      actions.resolveDialog(dialog.value);
      return true;
    }
    if (key.name === "enter" && dialog.kind === "editor") {
      store.setDialog({ ...dialog, value: `${dialog.value}\n` });
      return true;
    }
    if (key.name === "backspace") {
      store.setDialog({ ...dialog, value: dialog.value.slice(0, -1) });
      return true;
    }
    if (key.name === "char" && !key.ctrl && !key.alt) {
      const ch = key.text.length > 0 ? key.text : key.base === "space" ? " " : "";
      if (ch.length > 0) {
        store.setDialog({ ...dialog, value: `${dialog.value}${ch}` });
      }
      return true;
    }
    return true;
  };

  const handleKey = (key: Key): boolean => {
    const state = store.getState();
    const rawInput = tuiKeyToRawInput(key);

    // 1. Active dialog takes priority
    if (state.dialog) {
      return skinManager.handleKey(key, state, actions) || handleDialogKey(key, state);
    }

    // 2. Active capturing overlay receives raw VT input directly (e.g., ModelSelectorComponent)
    if (rawInput && tui.hasOverlay()) {
      const hasCapturing = tui
        .getOverlays()
        .some((overlay) => !overlay.hidden && !overlay.nonCapturing);
      if (hasCapturing) {
        if (tui.dispatchInput(rawInput)) {
          return true;
        }
      }
    }

    // 3. Active command palette handles its own navigation/typing except Ctrl+K / Esc / Ctrl+C
    if (state.palette.open) {
      if (
        (key.ctrl && !key.alt && key.name === "char" && key.base.toLowerCase() === "k") ||
        (key.name === "escape" && !key.ctrl && !key.alt)
      ) {
        actions.closePalette();
        return true;
      }
      if (key.ctrl && !key.alt && key.name === "char" && key.base.toLowerCase() === "c") {
        actions.closePalette();
        return true;
      }
      return skinManager.handleKey(key, state, actions);
    }

    // 4. Active composer slash-command / @file autocomplete popup
    const composerActive = !state.live.active && !state.customEditor;
    if (
      composerActive &&
      state.autocomplete.open &&
      state.autocomplete.items.length > 0 &&
      rawInput
    ) {
      if (key.name === "escape" || keybindings.matches(rawInput, "tui.select.cancel")) {
        autocomplete.cancel();
        return true;
      }
      if (key.name === "up" || keybindings.matches(rawInput, "tui.select.up")) {
        autocomplete.moveSelection(-1);
        return true;
      }
      if (key.name === "down" || keybindings.matches(rawInput, "tui.select.down")) {
        autocomplete.moveSelection(1);
        return true;
      }
      if (key.name === "pageup" || keybindings.matches(rawInput, "tui.select.pageUp")) {
        autocomplete.moveSelection(-6);
        return true;
      }
      if (key.name === "pagedown" || keybindings.matches(rawInput, "tui.select.pageDown")) {
        autocomplete.moveSelection(6);
        return true;
      }
      if (key.name === "tab" && !key.shift && !key.ctrl && !key.alt) {
        applyAutocompleteOutcome(autocomplete.applySelected(state.editorText));
        return true;
      }
      if (key.name === "enter" && !key.shift && !key.ctrl && !key.alt) {
        const outcome = autocomplete.confirmSelected(state.editorText);
        if (outcome.kind !== "none") {
          applyAutocompleteOutcome(outcome);
          return true;
        }
      }
    }

    // Explicit Tab triggers completion when composer has text (matches Pi Editor)
    if (
      composerActive &&
      !state.autocomplete.open &&
      key.name === "tab" &&
      !key.shift &&
      !key.ctrl &&
      !key.alt &&
      state.editorText.length > 0
    ) {
      void autocomplete.trigger(state.editorText, { force: true });
      return true;
    }

    // 5. Core pitui controls (Ctrl+C, Ctrl+D on empty, Ctrl+K palette when empty / Alt+K always, Alt+S skin)
    if (key.ctrl && !key.alt && key.name === "char") {
      const base = key.base.toLowerCase();
      if (base === "c") {
        if (currentSession?.isStreaming || state.phase === "streaming" || state.phase === "tool") {
          actions.abort();
        } else if (state.editorText.length > 0) {
          actions.setEditorText("", 0);
        } else {
          actions.quit();
        }
        return true;
      }
      if (base === "d" && state.editorText.length === 0) {
        actions.quit();
        return true;
      }
      if (base === "k" && (!composerActive || state.editorText.length === 0)) {
        actions.openPalette();
        return true;
      }
    }

    if (key.alt && !key.ctrl && key.name === "char") {
      const altBase = key.base.toLowerCase();
      if (altBase === "s") {
        actions.switchSkin(state.skin === "modern" ? "win95" : "modern");
        return true;
      }
      if (altBase === "k") {
        actions.openPalette();
        return true;
      }
    }

    // 6. Registered extension shortcuts (take precedence over built-in Pi actions, e.g., pi-live-codex Ctrl+L)
    if (rawInput && triggerExtensionShortcut(rawInput)) {
      return true;
    }

    // 7. Demo-mode Ctrl+L toggles simulated pi-live unless app.model.select wasn't rebound away from Ctrl+L
    if (
      demoDriver &&
      key.ctrl &&
      !key.alt &&
      key.name === "char" &&
      key.base.toLowerCase() === "l"
    ) {
      demoDriver.toggleLive();
      return true;
    }

    // 8. Pi KeybindingsManager actions (honors ~/.pi/agent/keybindings.json, e.g. Alt+P model selector)
    if (rawInput) {
      if (keybindings.matches(rawInput, "app.model.select")) {
        openModelSelector();
        return true;
      }
      if (keybindings.matches(rawInput, "app.model.cycleForward")) {
        cycleModel("forward");
        return true;
      }
      if (keybindings.matches(rawInput, "app.model.cycleBackward")) {
        cycleModel("backward");
        return true;
      }
      if (keybindings.matches(rawInput, "app.thinking.cycle")) {
        cycleThinkingLevel();
        return true;
      }
      if (keybindings.matches(rawInput, "app.tools.expand")) {
        actions.toggleToolsExpanded();
        return true;
      }
      if (keybindings.matches(rawInput, "app.session.new")) {
        actions.executeCommand("/new");
        return true;
      }
      if (keybindings.matches(rawInput, "app.session.resume")) {
        openSessionSelector();
        return true;
      }
      if (keybindings.matches(rawInput, "app.session.tree")) {
        openTreeSelector();
        return true;
      }
      if (keybindings.matches(rawInput, "app.session.fork")) {
        actions.executeCommand("/fork");
        return true;
      }
      if (keybindings.matches(rawInput, "app.session.rename")) {
        openRenameDialog();
        return true;
      }
    }

    if (key.name === "escape" && !key.ctrl && !key.alt) {
      if (tui.hasOverlay()) {
        tui.hideOverlay();
        return true;
      }
      if (currentSession?.isStreaming || state.phase !== "idle") {
        actions.abort();
        return true;
      }
    }

    // 9. Mounted custom editor (e.g., LiveVisualizer or VimEditor)
    if (rawInput && state.customEditor?.handleInput) {
      state.customEditor.handleInput(rawInput);
      ui.syncCustomEditorTelemetry();
      tui.requestRender();
      return true;
    }

    // 10. Delegate to active skin
    if (skinManager.handleKey(key, state, actions)) {
      return true;
    }

    // 11. Forward remaining raw input to any extension onTerminalInput listeners
    if (rawInput) {
      return tui.dispatchInput(rawInput);
    }

    return false;
  };

  const bindSession = async (session: AgentSession): Promise<void> => {
    unsubSessionEvents?.();
    unsubSessionEvents = null;
    currentSession = session;

    syncSessionMetadata(session);
    hydrateTranscriptFromSession(session);

    await session.bindExtensions({
      uiContext: ui,
      mode: "tui",
      commandContextActions: {
        waitForIdle: () => session.waitForIdle(),
        newSession: async (opts) => {
          if (!runtime) {
            return { cancelled: true };
          }
          return runtime.newSession(opts);
        },
        fork: async (entryId, opts) => {
          if (!runtime) {
            return { cancelled: true };
          }
          return runtime.fork(entryId, opts);
        },
        navigateTree: async (targetId, opts) => {
          const res = await session.navigateTree(targetId, opts);
          return { cancelled: res.cancelled };
        },
        switchSession: async (sessionPath, opts) => {
          if (!runtime) {
            return { cancelled: true };
          }
          return runtime.switchSession(sessionPath, opts);
        },
        reload: () => session.reload(),
      },
      abortHandler: () => {
        actions.abort();
      },
      shutdownHandler: () => {
        actions.quit();
      },
      onError: (err) => {
        store.pushToast(`Extension error (${err.extensionPath}): ${err.error}`, "error");
      },
    });

    unsubSessionEvents = session.subscribe(handleSessionEvent);
    syncSessionMetadata(session);
    autocomplete.rebuildProvider();
  };

  if (!demoMode && !options.skipRuntimeBoot) {
    if (options.offline) {
      process.env.PI_OFFLINE = "1";
      process.env.PI_SKIP_VERSION_CHECK = "1";
    }

    const resolvedExtensionPaths = resolveCliResourcePaths(cwd, options.extensions);
    const resolvedSkillPaths = resolveCliResourcePaths(cwd, options.skills);
    const resolvedPromptTemplatePaths = resolveCliResourcePaths(cwd, options.promptTemplates);
    const resolvedThemePaths = resolveCliResourcePaths(cwd, options.themes);

    const initialSessionManager = await openSessionManager(options, cwd);

    runtime = await createAgentSessionRuntime(
      async ({ cwd: targetCwd, agentDir: targetAgentDir, sessionManager, sessionStartEvent }) => {
        const runtimeSettingsManager =
          options.projectTrustOverride !== undefined
            ? SettingsManager.create(targetCwd, targetAgentDir, {
                projectTrusted: options.projectTrustOverride,
              })
            : undefined;

        const services = await createAgentSessionServices({
          cwd: targetCwd,
          agentDir: targetAgentDir,
          ...(runtimeSettingsManager ? { settingsManager: runtimeSettingsManager } : {}),
          ...(options.unknownFlags && options.unknownFlags.size > 0
            ? { extensionFlagValues: options.unknownFlags }
            : {}),
          resourceLoaderOptions: {
            eventBus,
            packageCommandOutput: "capture",
            additionalExtensionPaths: resolvedExtensionPaths,
            additionalSkillPaths: resolvedSkillPaths,
            additionalPromptTemplatePaths: resolvedPromptTemplatePaths,
            additionalThemePaths: resolvedThemePaths,
            noExtensions: options.noExtensions,
            disabledBuiltinExtensions: options.noMcp ? ["mcp"] : undefined,
            noSkills: options.noSkills,
            noPromptTemplates: options.noPromptTemplates,
            noThemes: options.noThemes,
            noContextFiles: options.noContextFiles,
            systemPrompt: options.systemPrompt,
            appendSystemPrompt: options.appendSystemPrompt,
            extensionFactories: [
              createCodemodeExtension(),
              createToolSearchExtension(),
              createMcpExtension(),
            ],
          },
        });

        const diagnostics: AgentSessionRuntimeDiagnostic[] = [...services.diagnostics];

        const modelPatterns = options.models ?? services.settingsManager.getEnabledModels();
        const { scopedModels, diagnostics: modelScopeDiagnostics } =
          modelPatterns && modelPatterns.length > 0
            ? await resolveModelScopeWithDiagnostics(modelPatterns, services.modelRuntime, {
                signal: AbortSignal.timeout(15_000),
              })
            : { scopedModels: [], diagnostics: [] };

        for (const diag of modelScopeDiagnostics) {
          diagnostics.push(diag);
          store.pushToast(diag.message, "warning");
        }

        let resolvedModel: ReturnType<typeof resolveCliModel>["model"];
        let resolvedThinking = options.thinking;
        let cliThinkingFromModel = false;

        if (options.provider && !options.model) {
          const message = `--provider requires --model (for example: --provider ${options.provider} --model <pattern>)`;
          diagnostics.push({ type: "error", message });
          store.pushToast(message, "error");
        }

        if (options.model) {
          const cliModel = resolveCliModel({
            cliProvider: options.provider,
            cliModel: options.model,
            cliThinking: options.thinking,
            inlineApiKey: Boolean(options.apiKey),
            modelRuntime: services.modelRuntime,
          });
          if (cliModel.warning) {
            diagnostics.push({ type: "warning", message: cliModel.warning });
            store.pushToast(cliModel.warning, "warning");
          }
          if (cliModel.error) {
            diagnostics.push({ type: "error", message: cliModel.error });
            store.pushToast(cliModel.error, "error");
          }
          if (cliModel.model) {
            resolvedModel = cliModel.model;
            if (!options.thinking && cliModel.thinkingLevel) {
              resolvedThinking = cliModel.thinkingLevel;
              cliThinkingFromModel = true;
            }
          }
        }

        const hasExistingSession = sessionManager.buildSessionContext().messages.length > 0;
        if (!resolvedModel && scopedModels.length > 0 && !hasExistingSession) {
          const savedProvider = services.settingsManager.getDefaultProvider();
          const savedModelId = services.settingsManager.getDefaultModel();
          const savedModel =
            savedProvider && savedModelId
              ? services.modelRuntime.getModel(savedProvider, savedModelId)
              : undefined;
          const savedInScope = savedModel
            ? scopedModels.find((sm) => modelsAreEqual(sm.model, savedModel))
            : undefined;
          const selectedScope = savedInScope ?? scopedModels[0];
          if (selectedScope) {
            resolvedModel = selectedScope.model;
            if (!options.thinking && selectedScope.thinkingLevel) {
              resolvedThinking = selectedScope.thinkingLevel;
            }
          }
        }

        if (options.thinking) {
          resolvedThinking = options.thinking;
        }

        if (options.apiKey) {
          if (!resolvedModel) {
            const message =
              "--api-key requires a model to be specified via --model, --provider/--model, or --models";
            diagnostics.push({ type: "error", message });
            store.pushToast(message, "error");
          } else {
            await services.modelRuntime.setRuntimeApiKey(resolvedModel.provider, options.apiKey);
          }
        }

        const noTools: "all" | "builtin" | undefined = options.noTools
          ? "all"
          : options.noBuiltinTools
            ? "builtin"
            : undefined;

        const result = await createAgentSessionFromServices({
          services,
          sessionManager,
          sessionStartEvent,
          model: resolvedModel,
          thinkingLevel: resolvedThinking,
          ...(scopedModels.length > 0
            ? {
                scopedModels: scopedModels.map((sm) => ({
                  model: sm.model,
                  thinkingLevel: sm.thinkingLevel,
                })),
              }
            : {}),
          ...(options.tools ? { tools: [...options.tools] } : {}),
          ...(options.excludeTools ? { excludeTools: [...options.excludeTools] } : {}),
          ...(noTools ? { noTools } : {}),
        });

        if (result.session.model && (options.thinking !== undefined || cliThinkingFromModel)) {
          result.session.setThinkingLevel(result.session.thinkingLevel);
        }

        return {
          ...result,
          services,
          diagnostics,
        };
      },
      {
        cwd,
        agentDir,
        sessionManager: initialSessionManager,
      },
    );

    runtime.setBeforeSessionInvalidate(() => {
      unsubSessionEvents?.();
      unsubSessionEvents = null;
      ui.setEditorComponent(undefined);
      ui.setHeader(undefined);
      ui.setFooter(undefined);
    });
    runtime.setRebindSession(bindSession);

    if (options.useTheme) {
      ui.setTheme(options.useTheme);
    }

    await bindSession(runtime.session);

    const startupMessages =
      options.messages && options.messages.length > 0
        ? options.messages
        : options.initialPrompt && options.initialPrompt.trim().length > 0
          ? [options.initialPrompt]
          : [];

    if (options.fileArgs && options.fileArgs.length > 0) {
      try {
        const { text: fileText, images } = await loadFileArguments(options.fileArgs, cwd);
        const firstMessage = startupMessages[0] ?? "";
        const combined = `${fileText}${firstMessage}`.trim();
        if (combined.length > 0 || images.length > 0) {
          store.addUserMessage(combined);
          void runtime.session
            .prompt(combined, images.length > 0 ? { images } : undefined)
            .catch((error: unknown) => {
              const message = error instanceof Error ? error.message : String(error);
              store.setError(message);
              store.pushToast(message, "error");
            });
        }
        for (const extraMessage of startupMessages.slice(1)) {
          if (extraMessage.trim().length > 0) {
            actions.submitPrompt(extraMessage);
          }
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        store.pushToast(`Failed to read @file argument: ${message}`, "error");
      }
    } else if (startupMessages.length > 0) {
      for (const message of startupMessages) {
        if (message.trim().length > 0) {
          actions.submitPrompt(message);
        }
      }
    }
  } else if (demoMode) {
    const demoPrompt =
      options.initialPrompt?.trim() ||
      (options.messages && options.messages.length > 0 ? options.messages.join(" ").trim() : "");
    if (demoPrompt.length > 0) {
      actions.submitPrompt(demoPrompt);
    }
  }

  return {
    store,
    tui,
    ui,
    keybindings,
    actions,
    skinManager,
    demo: demoDriver,
    get runtime() {
      return runtime;
    },
    get session() {
      return currentSession;
    },
    eventBus,

    getActiveSkin() {
      return skinManager.getActiveSkin();
    },

    render(frame: Frame) {
      if (frame.rect.columns !== tui.terminal.columns || frame.rect.rows !== tui.terminal.rows) {
        tui.resize(frame.rect.columns, frame.rect.rows);
      }
      store.pruneToasts();
      skinManager.render({
        frame,
        state: store.getState(),
        actions,
      });
    },

    handleKey,
    handleSessionEvent,

    async dispose() {
      autocomplete.dispose();
      demoDriver?.dispose();
      unsubSessionEvents?.();
      unsubSessionEvents = null;
      unsubLiveBridge();
      skinManager.dispose();
      ui.dispose();
      if (runtime) {
        await runtime.dispose();
        runtime = null;
      }
      currentSession = null;
    },
  };
}
