import type { Component } from "@earendil-works/pi-tui";
import type {
  AgentPhase,
  AppState,
  AutocompleteSuggestion,
  DialogModalState,
  DrawerState,
  DrawerTab,
  ExtensionOverlayEntry,
  ExtensionWidgetEntry,
  LiveTranscriptEntry,
  LiveVoiceState,
  MessageUsage,
  PaletteItem,
  PaletteState,
  QueueState,
  RetryState,
  SessionMetrics,
  SkinId,
  ToastLevel,
  ToolCallState,
  ToolDiffSummary,
  TranscriptItem,
} from "./types.ts";

const VELOCITY_WINDOW_MS = 2000;
const VELOCITY_HISTORY_LIMIT = 60;
const LIVE_HISTORY_LIMIT = 64;
const LIVE_TRANSCRIPT_LIMIT = 40;
const DEFAULT_TOAST_TTL_MS = 4500;
const PEAK_DECAY_PER_SAMPLE = 0.025;

interface TokenSample {
  tokens: number;
  at: number;
}

export type StoreListener = (state: Readonly<AppState>) => void;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(text.length / 4));
}

function summarizeArgs(args: Record<string, unknown>): string {
  const pathVal = args.path ?? args.file ?? args.filePath;
  if (typeof pathVal === "string" && pathVal.length > 0) {
    return pathVal;
  }
  const cmdVal = args.command ?? args.cmd;
  if (typeof cmdVal === "string" && cmdVal.length > 0) {
    const firstLine = cmdVal.split("\n")[0] ?? cmdVal;
    return firstLine.length > 72 ? `${firstLine.slice(0, 69)}...` : firstLine;
  }
  const queryVal = args.query ?? args.pattern;
  if (typeof queryVal === "string" && queryVal.length > 0) {
    return queryVal.length > 72 ? `${queryVal.slice(0, 69)}...` : queryVal;
  }
  const keys = Object.keys(args);
  if (keys.length === 0) {
    return "";
  }
  return keys.slice(0, 3).join(", ");
}

/** Extract line addition/removal counts from tool arguments or unified diff output. */
export function extractDiffSummary(
  name: string,
  args: Record<string, unknown>,
  output: string,
): ToolDiffSummary | undefined {
  let added = 0;
  let removed = 0;

  if (output.includes("@@") || output.includes("\n+") || output.includes("\n-")) {
    for (const line of output.split("\n")) {
      if (line.startsWith("+++") || line.startsWith("---")) {
        continue;
      }
      if (line.startsWith("+")) {
        added++;
      } else if (line.startsWith("-")) {
        removed++;
      }
    }
    if (added > 0 || removed > 0) {
      return { added, removed, files: 1 };
    }
  }

  const lowerName = name.toLowerCase();
  if (lowerName === "edit") {
    const edits = Array.isArray(args.edits) ? args.edits : [args];
    for (const entry of edits) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const oldText = typeof record.oldText === "string" ? record.oldText : "";
      const newText = typeof record.newText === "string" ? record.newText : "";
      if (oldText.length > 0) {
        removed += oldText.split("\n").length;
      }
      if (newText.length > 0) {
        added += newText.split("\n").length;
      }
    }
    if (added > 0 || removed > 0) {
      return { added, removed, files: 1 };
    }
  }

  if (lowerName === "write" && typeof args.content === "string") {
    const lines = args.content.length === 0 ? 0 : args.content.split("\n").length;
    if (lines > 0) {
      return { added: lines, removed: 0, files: 1 };
    }
  }

  return undefined;
}

function createInitialState(initial: Partial<AppState> = {}): AppState {
  const now = Date.now();
  return {
    skin: "modern",
    phase: "idle",
    cwd: process.cwd(),
    thinkingLevel: "off",
    workingVisible: false,
    toolsExpanded: false,
    transcript: [],
    activeTools: [],
    metrics: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
      contextTokens: 0,
      contextWindow: 200_000,
      contextPercent: 0,
      cost: 0,
      tokensPerSec: 0,
      velocityHistory: [],
      turnCount: 0,
      toolCallCount: 0,
    },
    compaction: {
      active: false,
      progress: 0,
    },
    retry: {
      active: false,
      attempt: 0,
      maxAttempts: 0,
      delayMs: 0,
    },
    queue: {
      steering: [],
      followUp: [],
    },
    live: {
      active: false,
      phase: "inactive",
      muted: false,
      inputLevel: 0,
      outputLevel: 0,
      inputPeak: 0,
      outputPeak: 0,
      historyInput: [],
      historyOutput: [],
      transcripts: [],
      attachmentCount: 0,
      updatedAt: now,
    },
    toasts: [],
    drawer: {
      open: false,
      tab: "session",
      width: 36,
    },
    palette: {
      open: false,
      query: "",
      selectedIndex: 0,
      items: [],
    },
    autocomplete: {
      open: false,
      prefix: "",
      selectedIndex: 0,
      items: [],
    },
    dialog: null,
    overlays: [],
    widgets: [],
    statuses: {},
    headerComponent: null,
    footerComponent: null,
    customEditor: null,
    editorText: "",
    editorCursor: 0,
    title: "pitui",
    clippyVisible: true,
    demoMode: false,
    ...initial,
  };
}

/** Reactive application state store shared by the Pi runtime and UI skins. */
export class AppStore {
  private state: AppState;
  private listeners = new Set<StoreListener>();
  private tokenSamples: TokenSample[] = [];
  private nextIdCounter = 1;
  private activeAssistantId: string | null = null;

  constructor(initial: Partial<AppState> = {}) {
    this.state = createInitialState(initial);
  }

  private nextId(prefix: string): string {
    const id = `${prefix}-${this.nextIdCounter}`;
    this.nextIdCounter += 1;
    return id;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  /** Return the current state snapshot. */
  getState(): Readonly<AppState> {
    return this.state;
  }

  /** Subscribe to state mutations; returns an unsubscribe callback. */
  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setSkin(skin: SkinId): void {
    if (this.state.skin === skin) {
      return;
    }
    this.state.skin = skin;
    this.emit();
  }

  setPhase(phase: AgentPhase): void {
    if (this.state.phase === phase) {
      return;
    }
    this.state.phase = phase;
    this.emit();
  }

  setSessionInfo(
    info: Partial<
      Pick<
        AppState,
        | "sessionId"
        | "sessionName"
        | "cwd"
        | "gitBranch"
        | "modelId"
        | "provider"
        | "thinkingLevel"
        | "title"
        | "demoMode"
      >
    >,
  ): void {
    Object.assign(this.state, info);
    this.emit();
  }

  setWorkingMessage(message: string | undefined, visible?: boolean): void {
    this.state.workingMessage = message;
    if (visible !== undefined) {
      this.state.workingVisible = visible;
    } else if (message !== undefined) {
      this.state.workingVisible = true;
    }
    this.emit();
  }

  setHiddenThinkingLabel(label: string | undefined): void {
    this.state.hiddenThinkingLabel = label;
    this.emit();
  }

  setError(message: string | undefined, now = Date.now()): void {
    this.state.lastError = message;
    this.state.lastErrorAt = message ? now : undefined;
    if (message) {
      this.state.phase = "error";
    } else if (this.state.phase === "error") {
      this.state.phase = "idle";
    }
    this.emit();
  }

  setEditorText(text: string, cursor?: number): void {
    const nextCursor = Math.max(0, Math.min(text.length, cursor ?? text.length));
    if (this.state.editorText === text && this.state.editorCursor === nextCursor) {
      return;
    }
    this.state.editorText = text;
    this.state.editorCursor = nextCursor;
    this.emit();
  }

  setEditorCursor(cursor: number): void {
    const nextCursor = Math.max(0, Math.min(this.state.editorText.length, cursor));
    if (this.state.editorCursor === nextCursor) {
      return;
    }
    this.state.editorCursor = nextCursor;
    this.emit();
  }

  setClippy(options: { visible?: boolean; message?: string }): void {
    if (options.visible !== undefined) {
      this.state.clippyVisible = options.visible;
    }
    if ("message" in options) {
      this.state.clippyMessage = options.message;
    }
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Transcript & Streaming
  // ---------------------------------------------------------------------------

  addUserMessage(text: string, now = Date.now()): string {
    const id = this.nextId("user");
    this.state.transcript.push({
      kind: "user",
      id,
      text,
      createdAt: now,
    });
    this.state.metrics.turnCount += 1;
    this.emit();
    return id;
  }

  startAssistantMessage(
    options: { id?: string; model?: string; provider?: string; now?: number } = {},
  ): string {
    const id = options.id ?? this.nextId("assistant");
    const now = options.now ?? Date.now();
    this.activeAssistantId = id;
    this.state.phase = "streaming";
    this.state.transcript.push({
      kind: "assistant",
      id,
      text: "",
      chunks: [],
      thinking: "",
      thinkingExpanded: false,
      streaming: true,
      createdAt: now,
      model: options.model ?? this.state.modelId,
      provider: options.provider ?? this.state.provider,
    });
    this.emit();
    return id;
  }

  private findActiveAssistant(now: number): Extract<TranscriptItem, { kind: "assistant" }> {
    if (this.activeAssistantId) {
      for (let i = this.state.transcript.length - 1; i >= 0; i--) {
        const item = this.state.transcript[i];
        if (item?.kind === "assistant" && item.id === this.activeAssistantId) {
          return item;
        }
      }
    }
    const id = this.startAssistantMessage({ now });
    const created = this.state.transcript.find(
      (item): item is Extract<TranscriptItem, { kind: "assistant" }> =>
        item.kind === "assistant" && item.id === id,
    );
    if (!created) {
      throw new Error("Failed to create active assistant transcript entry");
    }
    return created;
  }

  appendAssistantText(delta: string, now = Date.now()): void {
    if (delta.length === 0) {
      return;
    }
    const item = this.findActiveAssistant(now);
    item.text += delta;
    item.chunks.push({ text: delta, at: now });
    item.streaming = true;
    this.state.phase = "streaming";

    this.recordVelocitySample(estimateTokens(delta), now);
    this.emit();
  }

  appendAssistantThinking(delta: string, now = Date.now()): void {
    if (delta.length === 0) {
      return;
    }
    const item = this.findActiveAssistant(now);
    item.thinking += delta;
    item.streaming = true;
    this.state.phase = "thinking";
    this.emit();
  }

  finishAssistantMessage(options: { usage?: MessageUsage; now?: number } = {}): void {
    const now = options.now ?? Date.now();
    if (this.activeAssistantId) {
      for (let i = this.state.transcript.length - 1; i >= 0; i--) {
        const item = this.state.transcript[i];
        if (item?.kind === "assistant" && item.id === this.activeAssistantId) {
          item.streaming = false;
          item.completedAt = now;
          if (options.usage) {
            item.usage = options.usage;
          }
          break;
        }
      }
    }
    this.activeAssistantId = null;

    if (options.usage) {
      this.applyUsage(options.usage);
    }

    if (this.state.activeTools.length > 0) {
      this.state.phase = "tool";
    } else if (this.state.phase === "streaming" || this.state.phase === "thinking") {
      this.state.phase = "idle";
    }

    this.emit();
  }

  addSystemMessage(
    text: string,
    level: "info" | "warning" | "error" = "info",
    now = Date.now(),
  ): string {
    const id = this.nextId("sys");
    this.state.transcript.push({
      kind: "system",
      id,
      level,
      text,
      createdAt: now,
    });
    this.emit();
    return id;
  }

  addCompactionMessage(summary: string, tokensBefore?: number, now = Date.now()): string {
    const id = this.nextId("compact");
    this.state.transcript.push({
      kind: "compaction",
      id,
      summary,
      tokensBefore,
      createdAt: now,
    });
    this.emit();
    return id;
  }

  clearTranscript(): void {
    this.state.transcript = [];
    this.state.activeTools = [];
    this.activeAssistantId = null;
    this.tokenSamples = [];
    this.state.metrics.tokensPerSec = 0;
    this.state.metrics.velocityHistory = [];
    this.state.phase = "idle";
    this.emit();
  }

  toggleThinkingExpanded(itemId: string): void {
    for (const item of this.state.transcript) {
      if (item.kind === "assistant" && item.id === itemId) {
        item.thinkingExpanded = !item.thinkingExpanded;
        this.emit();
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Tool Execution Lifecycle
  // ---------------------------------------------------------------------------

  startTool(options: {
    id: string;
    name: string;
    args?: Record<string, unknown>;
    now?: number;
  }): ToolCallState {
    const now = options.now ?? Date.now();
    const args = options.args ?? {};
    const tool: ToolCallState = {
      id: options.id,
      name: options.name,
      args,
      argsSummary: summarizeArgs(args),
      status: "running",
      startedAt: now,
      partialOutput: "",
      output: "",
      isError: false,
      expanded: this.state.toolsExpanded,
    };

    this.state.activeTools.push(tool);
    this.state.transcript.push({
      kind: "tool",
      id: options.id,
      tool,
      createdAt: now,
    });
    this.state.metrics.toolCallCount += 1;
    this.state.phase = "tool";
    this.emit();
    return tool;
  }

  updateTool(id: string, partialOutput: string): void {
    const tool = this.findTool(id);
    if (!tool) {
      return;
    }
    tool.partialOutput = partialOutput;
    this.emit();
  }

  finishTool(
    id: string,
    options: { output: string; isError?: boolean; diff?: ToolDiffSummary; now?: number },
  ): void {
    const tool = this.findTool(id);
    if (!tool) {
      return;
    }
    const now = options.now ?? Date.now();
    const isError = options.isError ?? false;
    tool.output = options.output;
    tool.partialOutput = options.output;
    tool.isError = isError;
    tool.status = isError ? "error" : "done";
    tool.endedAt = now;
    tool.diff = options.diff ?? extractDiffSummary(tool.name, tool.args, options.output);

    this.state.activeTools = this.state.activeTools.filter((entry) => entry.id !== id);
    if (this.state.activeTools.length === 0 && this.state.phase === "tool") {
      this.state.phase = this.activeAssistantId ? "streaming" : "idle";
    }
    this.emit();
  }

  private findTool(id: string): ToolCallState | undefined {
    const active = this.state.activeTools.find((entry) => entry.id === id);
    if (active) {
      return active;
    }
    for (let i = this.state.transcript.length - 1; i >= 0; i--) {
      const item = this.state.transcript[i];
      if (item?.kind === "tool" && item.tool.id === id) {
        return item.tool;
      }
    }
    return undefined;
  }

  toggleToolExpanded(id: string): void {
    const tool = this.findTool(id);
    if (!tool) {
      return;
    }
    tool.expanded = !tool.expanded;
    this.emit();
  }

  setToolsExpanded(expanded: boolean): void {
    this.state.toolsExpanded = expanded;
    for (const item of this.state.transcript) {
      if (item.kind === "tool") {
        item.tool.expanded = expanded;
      }
    }
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Metrics & Rolling Velocity
  // ---------------------------------------------------------------------------

  private recordVelocitySample(tokens: number, now: number): void {
    if (tokens <= 0) {
      return;
    }
    this.tokenSamples.push({ tokens, at: now });
    const cutoff = now - VELOCITY_WINDOW_MS;
    while (this.tokenSamples.length > 0 && (this.tokenSamples[0]?.at ?? 0) < cutoff) {
      this.tokenSamples.shift();
    }

    let total = 0;
    for (const sample of this.tokenSamples) {
      total += sample.tokens;
    }
    const oldest = this.tokenSamples[0]?.at ?? now;
    const spanMs = Math.max(250, Math.min(VELOCITY_WINDOW_MS, now - oldest || 250));
    const rate = Math.round((total / (spanMs / 1000)) * 10) / 10;

    this.state.metrics.tokensPerSec = rate;
    this.state.metrics.velocityHistory.push(rate);
    if (this.state.metrics.velocityHistory.length > VELOCITY_HISTORY_LIMIT) {
      this.state.metrics.velocityHistory.shift();
    }
  }

  private applyUsage(usage: MessageUsage): void {
    const m = this.state.metrics;
    m.inputTokens += usage.input;
    m.outputTokens += usage.output;
    m.cacheReadTokens += usage.cacheRead;
    m.cacheWriteTokens += usage.cacheWrite;
    m.totalTokens = m.inputTokens + m.outputTokens + m.cacheReadTokens + m.cacheWriteTokens;
    m.cost += usage.cost;
    m.contextTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
    if (m.contextWindow > 0) {
      m.contextPercent = Math.min(100, (m.contextTokens / m.contextWindow) * 100);
    }
  }

  updateMetrics(partial: Partial<SessionMetrics>): void {
    Object.assign(this.state.metrics, partial);
    if (
      partial.contextPercent === undefined &&
      this.state.metrics.contextWindow > 0 &&
      (partial.contextTokens !== undefined || partial.contextWindow !== undefined)
    ) {
      this.state.metrics.contextPercent = Math.min(
        100,
        (this.state.metrics.contextTokens / this.state.metrics.contextWindow) * 100,
      );
    }
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Compaction, Retry & Queue
  // ---------------------------------------------------------------------------

  startCompaction(options: { reason?: string; tokensBefore?: number; now?: number } = {}): void {
    const now = options.now ?? Date.now();
    this.state.compaction = {
      active: true,
      progress: 0,
      reason: options.reason,
      tokensBefore: options.tokensBefore,
      startedAt: now,
    };
    this.state.phase = "compacting";
    this.emit();
  }

  updateCompactionProgress(progress: number): void {
    if (!this.state.compaction.active) {
      return;
    }
    this.state.compaction.progress = clamp01(progress);
    this.emit();
  }

  finishCompaction(summary?: string, now = Date.now()): void {
    const tokensBefore = this.state.compaction.tokensBefore;
    this.state.compaction = {
      active: false,
      progress: 1,
      tokensBefore,
    };
    if (this.state.phase === "compacting") {
      this.state.phase = "idle";
    }
    if (summary) {
      this.state.transcript.push({
        kind: "compaction",
        id: this.nextId("compact"),
        summary,
        tokensBefore,
        createdAt: now,
      });
    }
    this.emit();
  }

  setRetry(retry: Partial<RetryState>): void {
    this.state.retry = {
      ...this.state.retry,
      ...retry,
      active: retry.active ?? true,
    };
    if (this.state.retry.active) {
      this.state.phase = "retrying";
    }
    this.emit();
  }

  clearRetry(): void {
    this.state.retry = {
      active: false,
      attempt: 0,
      maxAttempts: 0,
      delayMs: 0,
    };
    if (this.state.phase === "retrying") {
      this.state.phase = "idle";
    }
    this.emit();
  }

  setQueue(queue: Partial<QueueState>): void {
    if (queue.steering !== undefined) {
      this.state.queue.steering = [...queue.steering];
    }
    if (queue.followUp !== undefined) {
      this.state.queue.followUp = [...queue.followUp];
    }
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Toasts
  // ---------------------------------------------------------------------------

  pushToast(
    message: string,
    level: ToastLevel = "info",
    ttlMs = DEFAULT_TOAST_TTL_MS,
    now = Date.now(),
  ): string {
    const id = this.nextId("toast");
    this.state.toasts.push({
      id,
      message,
      level,
      createdAt: now,
      ttlMs: Math.max(250, ttlMs),
    });
    this.emit();
    return id;
  }

  dismissToast(id: string): void {
    const before = this.state.toasts.length;
    this.state.toasts = this.state.toasts.filter((toast) => toast.id !== id);
    if (this.state.toasts.length !== before) {
      this.emit();
    }
  }

  pruneToasts(now = Date.now()): number {
    const before = this.state.toasts.length;
    this.state.toasts = this.state.toasts.filter((toast) => now - toast.createdAt < toast.ttlMs);
    const removed = before - this.state.toasts.length;
    if (removed > 0) {
      this.emit();
    }
    return removed;
  }

  // ---------------------------------------------------------------------------
  // Drawer, Palette & Dialog
  // ---------------------------------------------------------------------------

  setDrawer(partial: Partial<DrawerState>): void {
    Object.assign(this.state.drawer, partial);
    this.emit();
  }

  toggleDrawer(tab?: DrawerTab): void {
    if (tab && (!this.state.drawer.open || this.state.drawer.tab !== tab)) {
      this.state.drawer.open = true;
      this.state.drawer.tab = tab;
    } else {
      this.state.drawer.open = !this.state.drawer.open;
    }
    this.emit();
  }

  setPalette(partial: Partial<PaletteState>): void {
    Object.assign(this.state.palette, partial);
    this.emit();
  }

  openPalette(items?: PaletteItem[], query = ""): void {
    this.state.palette = {
      open: true,
      query,
      selectedIndex: 0,
      items: items ?? this.state.palette.items,
    };
    this.emit();
  }

  closePalette(): void {
    if (!this.state.palette.open) {
      return;
    }
    this.state.palette.open = false;
    this.state.palette.query = "";
    this.state.palette.selectedIndex = 0;
    this.emit();
  }

  setDialog(dialog: DialogModalState | null): void {
    this.state.dialog = dialog;
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Extension UI: Statuses, Widgets, Overlays & Custom Components
  // ---------------------------------------------------------------------------

  setStatus(key: string, text: string | undefined): void {
    if (text === undefined || text.length === 0) {
      if (key in this.state.statuses) {
        delete this.state.statuses[key];
        this.emit();
      }
      return;
    }
    if (this.state.statuses[key] === text) {
      return;
    }
    this.state.statuses[key] = text;
    this.emit();
  }

  setWidget(entry: ExtensionWidgetEntry): void {
    const index = this.state.widgets.findIndex((existing) => existing.key === entry.key);
    if (index >= 0) {
      this.state.widgets[index] = entry;
    } else {
      this.state.widgets.push(entry);
    }
    this.emit();
  }

  removeWidget(key: string): void {
    const before = this.state.widgets.length;
    this.state.widgets = this.state.widgets.filter((entry) => entry.key !== key);
    if (this.state.widgets.length !== before) {
      this.emit();
    }
  }

  addOverlay(entry: ExtensionOverlayEntry): void {
    const index = this.state.overlays.findIndex((existing) => existing.id === entry.id);
    if (index >= 0) {
      this.state.overlays[index] = entry;
    } else {
      this.state.overlays.push(entry);
    }
    this.emit();
  }

  updateOverlay(id: string, partial: Partial<ExtensionOverlayEntry>): void {
    const entry = this.state.overlays.find((existing) => existing.id === id);
    if (!entry) {
      return;
    }
    Object.assign(entry, partial);
    this.emit();
  }

  removeOverlay(id: string): void {
    const before = this.state.overlays.length;
    this.state.overlays = this.state.overlays.filter((entry) => entry.id !== id);
    if (this.state.overlays.length !== before) {
      this.emit();
    }
  }

  setOverlays(overlays: readonly ExtensionOverlayEntry[]): void {
    this.state.overlays = [...overlays];
    this.emit();
  }

  setHeaderComponent(component: Component | null): void {
    this.state.headerComponent = component;
    this.emit();
  }

  setFooterComponent(component: Component | null): void {
    this.state.footerComponent = component;
    this.emit();
  }

  setCustomEditor(component: Component | null): void {
    this.state.customEditor = component;
    this.emit();
  }

  // ---------------------------------------------------------------------------
  // Live Voice Telemetry (pi-live)
  // ---------------------------------------------------------------------------

  updateLiveState(
    partial: Partial<Omit<LiveVoiceState, "historyInput" | "historyOutput">>,
    now = Date.now(),
  ): void {
    const prevActive = this.state.live.active;
    Object.assign(this.state.live, partial, { updatedAt: now });
    if (this.state.live.active && !prevActive && this.state.live.startedAt === undefined) {
      this.state.live.startedAt = now;
    }
    if (!this.state.live.active) {
      this.state.live.phase = "inactive";
      this.state.live.inputLevel = 0;
      this.state.live.outputLevel = 0;
    }
    this.emit();
  }

  pushLiveLevels(inputLevel: number, outputLevel: number, now = Date.now()): void {
    const live = this.state.live;
    const clampedIn = live.muted ? 0 : clamp01(inputLevel);
    const clampedOut = clamp01(outputLevel);

    live.inputLevel = clampedIn;
    live.outputLevel = clampedOut;
    live.inputPeak =
      clampedIn >= live.inputPeak
        ? clampedIn
        : Math.max(clampedIn, live.inputPeak - PEAK_DECAY_PER_SAMPLE);
    live.outputPeak =
      clampedOut >= live.outputPeak
        ? clampedOut
        : Math.max(clampedOut, live.outputPeak - PEAK_DECAY_PER_SAMPLE);

    live.historyInput.push(clampedIn);
    if (live.historyInput.length > LIVE_HISTORY_LIMIT) {
      live.historyInput.shift();
    }
    live.historyOutput.push(clampedOut);
    if (live.historyOutput.length > LIVE_HISTORY_LIMIT) {
      live.historyOutput.shift();
    }
    live.updatedAt = now;
    this.emit();
  }

  addLiveTranscript(
    entry: Omit<LiveTranscriptEntry, "id" | "at"> & { id?: string; at?: number },
  ): void {
    const now = entry.at ?? Date.now();
    const list = this.state.live.transcripts;
    const last = list[list.length - 1];

    // Update in-place if the last utterance for this role is non-final or identical text
    if (last && last.role === entry.role && (!last.final || last.text === entry.text)) {
      last.text = entry.text;
      last.final = entry.final;
      last.at = now;
    } else {
      list.push({
        id: entry.id ?? this.nextId("live-tx"),
        role: entry.role,
        text: entry.text,
        final: entry.final,
        at: now,
      });
      if (list.length > LIVE_TRANSCRIPT_LIMIT) {
        list.shift();
      }
    }
    this.state.live.updatedAt = now;
    this.emit();
  }

  setAutocomplete(params: {
    open: boolean;
    prefix: string;
    items: AutocompleteSuggestion[];
    selectedIndex?: number;
  }): void {
    const prevSelected = this.state.autocomplete.items[this.state.autocomplete.selectedIndex];
    let nextIdx = params.selectedIndex ?? 0;
    if (params.selectedIndex === undefined && prevSelected) {
      const preserved = params.items.findIndex((item) => item.value === prevSelected.value);
      if (preserved >= 0) {
        nextIdx = preserved;
      }
    }
    const clampedIdx =
      params.items.length > 0 ? Math.max(0, Math.min(params.items.length - 1, nextIdx)) : 0;
    this.state.autocomplete = {
      open: params.open && params.items.length > 0,
      prefix: params.prefix,
      items: params.items,
      selectedIndex: clampedIdx,
    };
    this.emit();
  }

  closeAutocomplete(): void {
    if (!this.state.autocomplete.open && this.state.autocomplete.items.length === 0) {
      return;
    }
    this.state.autocomplete = {
      open: false,
      prefix: "",
      selectedIndex: 0,
      items: [],
    };
    this.emit();
  }

  moveAutocompleteSelection(delta: number): void {
    const ac = this.state.autocomplete;
    if (!ac.open || ac.items.length === 0) {
      return;
    }
    const count = ac.items.length;
    const next = (((ac.selectedIndex + delta) % count) + count) % count;
    if (next === ac.selectedIndex) {
      return;
    }
    ac.selectedIndex = next;
    this.emit();
  }

  resetLive(now = Date.now()): void {
    this.state.live = {
      active: false,
      phase: "inactive",
      muted: false,
      inputLevel: 0,
      outputLevel: 0,
      inputPeak: 0,
      outputPeak: 0,
      historyInput: [],
      historyOutput: [],
      transcripts: [],
      attachmentCount: 0,
      updatedAt: now,
    };
    this.emit();
  }
}

/** Factory helper for creating a new `AppStore`. */
export function createAppStore(initial: Partial<AppState> = {}): AppStore {
  return new AppStore(initial);
}
