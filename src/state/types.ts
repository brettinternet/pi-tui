import type {
  Component,
  OverlayBounds,
  OverlayOptions,
  TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { Frame, Key } from "tui";

/** Supported animated UI skins. */
export type SkinId = "modern" | "win95";

/** High-level agent execution phase driving skin motion and color accents. */
export type AgentPhase =
  | "idle"
  | "thinking"
  | "streaming"
  | "tool"
  | "compacting"
  | "retrying"
  | "error";

/** A single streamed text delta with its arrival timestamp for token bloom. */
export interface StreamChunk {
  text: string;
  at: number;
}

/** Summarized line delta for file-editing tools. */
export interface ToolDiffSummary {
  added: number;
  removed: number;
  files?: number;
}

/** Lifecycle status of an invoked tool. */
export type ToolStatus = "running" | "done" | "error";

/** View-model for a tool call shown in the transcript and drawers/TaskMgr. */
export interface ToolCallState {
  id: string;
  name: string;
  args: Record<string, unknown>;
  argsSummary: string;
  status: ToolStatus;
  startedAt: number;
  endedAt?: number;
  partialOutput: string;
  output: string;
  isError: boolean;
  expanded: boolean;
  diff?: ToolDiffSummary;
}

/** Token and cost usage snapshot for a single assistant message. */
export interface MessageUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

/** A single entry in the conversation transcript. */
export type TranscriptItem =
  | {
      kind: "user";
      id: string;
      text: string;
      createdAt: number;
    }
  | {
      kind: "assistant";
      id: string;
      text: string;
      chunks: StreamChunk[];
      thinking: string;
      thinkingExpanded: boolean;
      streaming: boolean;
      createdAt: number;
      completedAt?: number;
      model?: string;
      provider?: string;
      usage?: MessageUsage;
    }
  | {
      kind: "tool";
      id: string;
      tool: ToolCallState;
      createdAt: number;
    }
  | {
      kind: "system";
      id: string;
      level: "info" | "warning" | "error";
      text: string;
      createdAt: number;
    }
  | {
      kind: "compaction";
      id: string;
      summary: string;
      tokensBefore?: number;
      createdAt: number;
    };

/** Phase of an active pi-live (live-codex) voice session. */
export type LivePhase =
  | "inactive"
  | "connecting"
  | "listening"
  | "speaking"
  | "thinking"
  | "working"
  | "muted"
  | "error";

/** A single voice transcript utterance from pi-live. */
export interface LiveTranscriptEntry {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  at: number;
  final: boolean;
}

/** Live voice telemetry and ring-buffered waveform levels for pi-live. */
export interface LiveVoiceState {
  active: boolean;
  phase: LivePhase;
  muted: boolean;
  inputLevel: number;
  outputLevel: number;
  inputPeak: number;
  outputPeak: number;
  historyInput: number[];
  historyOutput: number[];
  transcripts: LiveTranscriptEntry[];
  attachmentCount: number;
  workStatus?: string;
  error?: string;
  startedAt?: number;
  updatedAt: number;
}

/** Severity level for transient toast notifications. */
export type ToastLevel = "info" | "success" | "warning" | "error";

/** Transient toast notification with TTL metadata. */
export interface ToastItem {
  id: string;
  message: string;
  level: ToastLevel;
  createdAt: number;
  ttlMs: number;
}

/** Inspector drawer tabs in the Modern skin. */
export type DrawerTab = "session" | "tools" | "context" | "diff";

/** State of the right-hand inspector drawer. */
export interface DrawerState {
  open: boolean;
  tab: DrawerTab;
  width: number;
}

/** Actionable item inside the command palette. */
export interface PaletteItem {
  id: string;
  label: string;
  description?: string;
  category?: string;
  shortcut?: string;
  action: () => void;
}

/** State of the command palette modal. */
export interface PaletteState {
  open: boolean;
  query: string;
  selectedIndex: number;
  items: PaletteItem[];
}

/** Single suggestion inside the composer slash-command / `@file` autocomplete popup. */
export interface AutocompleteSuggestion {
  value: string;
  label: string;
  description?: string;
}

/** State of the composer slash-command & argument autocomplete popup. */
export interface AutocompleteState {
  open: boolean;
  prefix: string;
  selectedIndex: number;
  items: AutocompleteSuggestion[];
}

/** Native modal dialogs requested by Pi extensions via ExtensionUIContext. */
export type DialogModalState =
  | {
      kind: "select";
      id: string;
      title: string;
      options: string[];
      selectedIndex: number;
      resolve: (value: string | undefined) => void;
    }
  | {
      kind: "confirm";
      id: string;
      title: string;
      message: string;
      selectedButton: "confirm" | "cancel";
      resolve: (value: boolean) => void;
    }
  | {
      kind: "input";
      id: string;
      title: string;
      placeholder?: string;
      value: string;
      resolve: (value: string | undefined) => void;
    }
  | {
      kind: "editor";
      id: string;
      title: string;
      value: string;
      resolve: (value: string | undefined) => void;
    };

/** Alias for DialogModalState for external consumers. */
export type ModalState = DialogModalState;

/** Bridged pi-tui overlay mounted by an extension or Pi built-in selector. */
export interface ExtensionOverlayEntry {
  id: string;
  component: Component;
  options?: OverlayOptions;
  hidden: boolean;
  nonCapturing: boolean;
  focusOrder: number;
  bounds?: OverlayBounds;
  onClose?: () => void;
}

/** Bridged pi-tui widget mounted above or below the composer. */
export interface ExtensionWidgetEntry {
  key: string;
  placement: "aboveEditor" | "belowEditor";
  lines?: string[];
  component?: Component;
}

/** Cumulative session telemetry and streaming velocity history. */
export interface SessionMetrics {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  contextTokens: number;
  contextWindow: number;
  contextPercent: number;
  cost: number;
  tokensPerSec: number;
  velocityHistory: number[];
  turnCount: number;
  toolCallCount: number;
}

/** Active compaction progress state (drives Modern progress and Pi 95 Defrag). */
export interface CompactionState {
  active: boolean;
  progress: number;
  reason?: string;
  startedAt?: number;
  tokensBefore?: number;
}

/** Active auto-retry backoff state. */
export interface RetryState {
  active: boolean;
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  errorMessage?: string;
  startedAt?: number;
}

/** Queued user messages waiting to be dispatched to the agent. */
export interface QueueState {
  steering: string[];
  followUp: string[];
}

/** Complete reactive application state shared by the runtime and all skins. */
export interface AppState {
  skin: SkinId;
  phase: AgentPhase;
  sessionId?: string;
  sessionName?: string;
  cwd: string;
  gitBranch?: string;
  modelId?: string;
  provider?: string;
  thinkingLevel: string;
  workingMessage?: string;
  workingVisible: boolean;
  hiddenThinkingLabel?: string;
  toolsExpanded: boolean;
  lastError?: string;
  lastErrorAt?: number;
  transcript: TranscriptItem[];
  activeTools: ToolCallState[];
  metrics: SessionMetrics;
  compaction: CompactionState;
  retry: RetryState;
  queue: QueueState;
  live: LiveVoiceState;
  toasts: ToastItem[];
  drawer: DrawerState;
  palette: PaletteState;
  autocomplete: AutocompleteState;
  dialog: DialogModalState | null;
  overlays: ExtensionOverlayEntry[];
  widgets: ExtensionWidgetEntry[];
  statuses: Record<string, string>;
  headerComponent: Component | null;
  footerComponent: Component | null;
  customEditor: Component | null;
  editorText: string;
  editorCursor: number;
  title: string;
  clippyVisible: boolean;
  clippyMessage?: string;
  demoMode: boolean;
}

/** Actions exposed by the runtime to skins for user interactions. */
export interface SkinActions {
  submitPrompt(text: string): void;
  abort(): void;
  switchSkin(skin: SkinId): void;
  toggleDrawer(tab?: DrawerTab): void;
  openPalette(initialQuery?: string): void;
  closePalette(): void;
  executeCommand(command: string): void;
  toggleToolsExpanded(): void;
  toggleToolExpanded(toolId: string): void;
  toggleThinkingExpanded(itemId: string): void;
  setEditorText(text: string, cursor?: number): void;
  editComposerKey?(key: Key): boolean;
  selectAutocomplete?(index: number): void;
  resolveDialog(value: unknown): void;
  dismissToast(id: string): void;
  toggleLiveMute?(): void;
  stopLive?(): void;
  startLive?(): void;
  toggleClippy?(): void;
  forwardInputToPi(rawInput: string): void;
  forwardMouseToPi(event: TuiMouseEvent, component?: Component): void;
  quit(): void;
}

/** Render context passed to a skin on every frame. */
export interface SkinRenderContext {
  frame: Frame;
  state: Readonly<AppState>;
  actions: SkinActions;
}

/** Swappable terminal UI skin contract. */
export interface Skin {
  readonly id: SkinId;
  readonly name: string;
  render(ctx: SkinRenderContext): void;
  handleKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean;
  onActivate?(state: Readonly<AppState>): void;
  onDeactivate?(): void;
  dispose?(): void;
}
