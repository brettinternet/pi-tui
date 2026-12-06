import {
  type AutocompleteProviderFactory,
  type ExtensionUIContext,
  type ExtensionUIDialogOptions,
  type ExtensionWidgetOptions,
  getSelectListTheme,
  initTheme,
  type KeybindingsManager as PiKeybindingsManagerType,
  type ReadonlyFooterDataProvider,
  Theme,
  type ThemeBg,
  type ThemeColor,
  type WorkingIndicatorOptions,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type EditorComponent,
  type EditorTheme,
  type KeybindingsConfig,
  type OverlayHandle,
  type OverlayOptions,
  type ProgramStatus,
  TUI_KEYBINDINGS,
  KeybindingsManager as TuiKeybindingsManager,
} from "@earendil-works/pi-tui";

type EditorFactory = NonNullable<Parameters<ExtensionUIContext["setEditorComponent"]>[0]>;

import { applyLiveVisualizerFrame } from "../bridge/live-parser.ts";
import type { ShimTUI } from "../bridge/shim-tui.ts";
import type { AppStore } from "../state/store.ts";

type DisposableComponent = Component & { dispose?(): void };

const ANSI_STRIP_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI escapes for live detection
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|_[^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

const LIVE_SIGNAL_RE = /\b(?:listening|speaking|connecting|reconnecting|muted|live voice|voice)\b/i;
const SPECTRUM_GLYPH_RE = /[▁▂▃▄▅▆▇█░▒▓]{4,}|[\u2800-\u28ff]{4,}/;

const DEFAULT_DARK_FG: Record<ThemeColor, string> = {
  accent: "#c678dd",
  border: "#5c6bc0",
  borderAccent: "#c678dd",
  borderMuted: "#5c6370",
  success: "#98c379",
  error: "#e06c75",
  warning: "#e5c07b",
  muted: "#abb2bf",
  dim: "#7f848e",
  text: "#dcdfe4",
  thinkingText: "#9da5b4",
  userMessageText: "#dcdfe4",
  customMessageText: "#abb2bf",
  customMessageLabel: "#c678dd",
  toolTitle: "#dcdfe4",
  toolOutput: "#abb2bf",
  mdHeading: "#e5c07b",
  mdLink: "#61afef",
  mdLinkUrl: "#abb2bf",
  mdCode: "#c678dd",
  mdCodeBlock: "#98c379",
  mdCodeBlockBorder: "#5c6370",
  mdQuote: "#abb2bf",
  mdQuoteBorder: "#5c6370",
  mdHr: "#5c6370",
  mdListBullet: "#c678dd",
  toolDiffAdded: "#98c379",
  toolDiffRemoved: "#e06c75",
  toolDiffContext: "#abb2bf",
  syntaxComment: "#7f848e",
  syntaxKeyword: "#61afef",
  syntaxFunction: "#e5c07b",
  syntaxVariable: "#56b6c2",
  syntaxString: "#d19a66",
  syntaxNumber: "#98c379",
  syntaxType: "#c678dd",
  syntaxOperator: "#abb2bf",
  syntaxPunctuation: "#abb2bf",
  thinkingOff: "#5c6370",
  thinkingMinimal: "#6c7893",
  thinkingLow: "#5c85d6",
  thinkingMedium: "#9a6dd7",
  thinkingHigh: "#c678dd",
  thinkingXhigh: "#e06c9f",
  thinkingMax: "#f08a4b",
  bashMode: "#56b6c2",
  scrollbarThumb: "#8b93a7",
  scrollbarTrack: "#3b4048",
  searchMatchText: "#dcdfe4",
};

const DEFAULT_DARK_BG: Record<ThemeBg, string> = {
  selectedBg: "#2c324a",
  userMessageBg: "#283044",
  customMessageBg: "#35263d",
  toolPendingBg: "#282c34",
  toolSuccessBg: "#1f352b",
  toolErrorBg: "#3d2424",
  searchMatchBg: "#4a4122",
};

const DEFAULT_LIGHT_FG: Record<ThemeColor, string> = {
  ...DEFAULT_DARK_FG,
  accent: "#7c3aed",
  border: "#4f46e5",
  borderAccent: "#7c3aed",
  borderMuted: "#9ca3af",
  success: "#15803d",
  error: "#b91c1c",
  warning: "#b45309",
  muted: "#4b5563",
  dim: "#6b7280",
  text: "#111827",
  thinkingText: "#4b5563",
  userMessageText: "#111827",
  customMessageText: "#374151",
  customMessageLabel: "#7c3aed",
  toolTitle: "#111827",
  toolOutput: "#374151",
  searchMatchText: "#111827",
};

const DEFAULT_LIGHT_BG: Record<ThemeBg, string> = {
  selectedBg: "#dbeafe",
  userMessageBg: "#eff6ff",
  customMessageBg: "#f5f3ff",
  toolPendingBg: "#f3f4f6",
  toolSuccessBg: "#dcfce7",
  toolErrorBg: "#fee2e2",
  searchMatchBg: "#fef08a",
};

/** KeybindingsManager shim satisfying Pi's extended KeybindingsManager contract. */
export class PiKeybindingsShim extends TuiKeybindingsManager {
  private effectiveConfig: KeybindingsConfig;

  constructor(config: KeybindingsConfig = {}) {
    super(TUI_KEYBINDINGS, config);
    this.effectiveConfig = { ...config };
  }

  reload(): void {
    // Config is kept in memory for pi-tui.
  }

  getEffectiveConfig(): KeybindingsConfig {
    return { ...this.effectiveConfig };
  }
}

/** Create a built-in Pi `Theme` instance without touching disk. */
export function createBuiltinPiTheme(appearance: "dark" | "light" = "dark"): Theme {
  return new Theme(
    appearance === "dark" ? DEFAULT_DARK_FG : DEFAULT_LIGHT_FG,
    appearance === "dark" ? DEFAULT_DARK_BG : DEFAULT_LIGHT_BG,
    "truecolor",
    { name: appearance, appearance },
  );
}

/** Options for `createExtensionUIContext`. */
export interface CreateExtensionUIContextOptions {
  store: AppStore;
  tui: ShimTUI;
  keybindings?: PiKeybindingsManagerType;
  theme?: Theme;
  themes?: readonly Theme[];
  getAvailableProviderCount?: () => number;
  livePollIntervalMs?: number;
  onThemeChange?: (theme: Theme) => void;
  onBlockedChange?: (
    blocked: { kind: NonNullable<ProgramStatus["kind"]>; message: string } | null,
  ) => void;
}

/** `ExtensionUIContext` augmented with runtime coordination helpers. */
export interface ManagedExtensionUIContext extends ExtensionUIContext {
  /** Resolve the active modal dialog from a skin or keyboard handler. */
  resolveDialog(value: unknown): void;
  /** Poll and sync active custom editor output (e.g. `LiveVisualizer`) into `AppStore.live`. */
  syncCustomEditorTelemetry(now?: number): void;
  /** Return registered autocomplete provider factories. */
  getAutocompleteProviders(): readonly AutocompleteProviderFactory[];
  /** Return the current working indicator configuration, if set. */
  getWorkingIndicator(): WorkingIndicatorOptions | undefined;
  /** Return the active blocked program status, if any. */
  getBlockedStatus(): { kind: NonNullable<ProgramStatus["kind"]>; message: string } | null;
  /** Dispose mounted widgets, header, footer, custom editor, timers, and listeners. */
  dispose(): void;
}

interface ActiveDialogController {
  id: string;
  finish: (value: unknown) => void;
  cancel: () => void;
}

function isLiveVisualizerCandidate(component: Component, lines: readonly string[]): boolean {
  const ctorName = component.constructor?.name?.toLowerCase() ?? "";
  if (ctorName.includes("livevisualizer") || ctorName.includes("live_visualizer")) {
    return true;
  }
  const joined = lines.map((line) => line.replace(ANSI_STRIP_RE, "")).join("\n");
  return LIVE_SIGNAL_RE.test(joined) || SPECTRUM_GLYPH_RE.test(joined);
}

/**
 * Create a complete Pi `ExtensionUIContext` (for `mode: "tui"`) wired to `AppStore` and `ShimTUI`.
 */
export function createExtensionUIContext(
  options: CreateExtensionUIContextOptions,
): ManagedExtensionUIContext {
  const { store, tui } = options;
  const keybindings = (options.keybindings ??
    (new PiKeybindingsShim() as unknown as PiKeybindingsManagerType)) as PiKeybindingsManagerType;

  // Ensure Pi's internal theme singleton is initialized for built-in selector components.
  try {
    initTheme("dark", false);
  } catch {
    // Non-fatal in minimal test environments.
  }

  const themeMap = new Map<string, Theme>();
  const defaultDark = createBuiltinPiTheme("dark");
  const defaultLight = createBuiltinPiTheme("light");
  themeMap.set("dark", defaultDark);
  themeMap.set("light", defaultLight);

  if (options.themes) {
    for (const entry of options.themes) {
      if (entry.name) {
        themeMap.set(entry.name, entry);
      }
    }
  }

  let currentTheme = options.theme ?? defaultDark;
  if (currentTheme.name) {
    themeMap.set(currentTheme.name, currentTheme);
  }

  const branchListeners = new Set<() => void>();
  let lastBranch = store.getState().gitBranch ?? null;
  const unsubStoreBranch = store.subscribe((state) => {
    const nextBranch = state.gitBranch ?? null;
    if (nextBranch !== lastBranch) {
      lastBranch = nextBranch;
      for (const listener of branchListeners) {
        listener();
      }
    }
  });

  const statusMap = new Map<string, string>(Object.entries(store.getState().statuses));
  const footerData: ReadonlyFooterDataProvider = {
    getGitBranch: () => store.getState().gitBranch ?? null,
    getExtensionStatuses: () => statusMap,
    getAvailableProviderCount: () => options.getAvailableProviderCount?.() ?? 1,
    onBranchChange: (callback) => {
      branchListeners.add(callback);
      return () => {
        branchListeners.delete(callback);
      };
    },
  };

  let dialogCounter = 1;
  let activeDialog: ActiveDialogController | null = null;
  const widgetDisposables = new Map<string, DisposableComponent>();
  let headerComponent: DisposableComponent | null = null;
  let footerComponent: DisposableComponent | null = null;
  let customEditorFactory: EditorFactory | undefined;
  let customEditorInstance: (EditorComponent & { dispose?(): void }) | null = null;
  let customEditorLiveDetected = false;
  let livePollTimer: ReturnType<typeof setInterval> | null = null;
  const terminalInputUnsubs = new Set<() => void>();
  const autocompleteProviders: AutocompleteProviderFactory[] = [];
  let workingIndicator: WorkingIndicatorOptions | undefined;
  let blockedStatus: { kind: NonNullable<ProgramStatus["kind"]>; message: string } | null = null;

  const setBlockedStatus = (
    next: { kind: NonNullable<ProgramStatus["kind"]>; message: string } | null,
  ): void => {
    blockedStatus = next;
    options.onBlockedChange?.(next);
  };

  const buildEditorTheme = (): EditorTheme => {
    let selectList: EditorTheme["selectList"];
    try {
      selectList = getSelectListTheme();
    } catch {
      selectList = {
        selectedPrefix: (s) => s,
        selectedText: (s) => s,
        description: (s) => s,
        scrollInfo: (s) => s,
        noMatch: (s) => s,
      };
    }
    return {
      borderColor: (s) => currentTheme.fg("border", s),
      selectList,
    };
  };

  const stopLivePolling = (): void => {
    if (livePollTimer !== null) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
  };

  const syncCustomEditorTelemetry = (now = Date.now()): void => {
    if (!customEditorInstance) {
      return;
    }
    const width = Math.max(40, tui.terminal.columns);
    let lines: readonly string[];
    try {
      lines = customEditorInstance.render(width);
    } catch {
      return;
    }
    if (customEditorLiveDetected || isLiveVisualizerCandidate(customEditorInstance, lines)) {
      customEditorLiveDetected = true;
      applyLiveVisualizerFrame(lines, store, now);
    }
  };

  const openManagedDialog = <T>(
    createState: (
      id: string,
      resolve: (value: T) => void,
    ) => NonNullable<ReturnType<AppStore["getState"]>["dialog"]>,
    cancelValue: T,
    coerce: (value: unknown) => T,
    opts?: ExtensionUIDialogOptions,
  ): Promise<T> => {
    if (opts?.signal?.aborted) {
      return Promise.resolve(cancelValue);
    }

    if (activeDialog) {
      activeDialog.cancel();
    }

    return new Promise<T>((resolvePromise) => {
      const id = `dialog-${dialogCounter++}`;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (opts?.signal) {
          opts.signal.removeEventListener("abort", onAbort);
        }
        if (activeDialog?.id === id) {
          activeDialog = null;
        }
        if (store.getState().dialog?.id === id) {
          store.setDialog(null);
        }
      };

      const finish = (rawValue: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolvePromise(coerce(rawValue));
      };

      const cancel = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolvePromise(cancelValue);
      };

      const onAbort = (): void => {
        cancel();
      };

      if (opts?.signal) {
        opts.signal.addEventListener("abort", onAbort, { once: true });
      }

      if (opts?.timeout !== undefined && opts.timeout > 0) {
        timer = setTimeout(() => {
          cancel();
        }, opts.timeout);
      }

      activeDialog = { id, finish, cancel };
      const modalState = createState(id, (value: T) => finish(value));
      store.setDialog(modalState);
      tui.requestRender();
    });
  };

  const ui: ManagedExtensionUIContext = {
    select(title, optionList, opts) {
      return openManagedDialog<string | undefined>(
        (id, resolve) => ({
          kind: "select",
          id,
          title,
          options: [...optionList],
          selectedIndex: 0,
          resolve,
        }),
        undefined,
        (value) => (typeof value === "string" ? value : undefined),
        opts,
      );
    },

    confirm(title, message, opts) {
      return openManagedDialog<boolean>(
        (id, resolve) => ({
          kind: "confirm",
          id,
          title,
          message,
          selectedButton: "confirm",
          resolve,
        }),
        false,
        (value) => Boolean(value),
        opts,
      );
    },

    input(title, placeholder, opts) {
      return openManagedDialog<string | undefined>(
        (id, resolve) => ({
          kind: "input",
          id,
          title,
          placeholder,
          value: "",
          resolve,
        }),
        undefined,
        (value) => (typeof value === "string" ? value : undefined),
        opts,
      );
    },

    editor(title, prefill) {
      return openManagedDialog<string | undefined>(
        (id, resolve) => ({
          kind: "editor",
          id,
          title,
          value: prefill ?? "",
          resolve,
        }),
        undefined,
        (value) => (typeof value === "string" ? value : undefined),
      );
    },

    notify(message, type) {
      store.pushToast(message, type ?? "info");
    },

    onTerminalInput(handler) {
      const unsub = tui.addInputListener(handler);
      const wrappedUnsub = () => {
        terminalInputUnsubs.delete(wrappedUnsub);
        unsub();
      };
      terminalInputUnsubs.add(wrappedUnsub);
      return wrappedUnsub;
    },

    setStatus(key, text) {
      if (text === undefined || text.length === 0) {
        statusMap.delete(key);
      } else {
        statusMap.set(key, text);
      }
      store.setStatus(key, text);
    },

    setWorkingMessage(message) {
      store.setWorkingMessage(message, message !== undefined ? true : undefined);
    },

    setWorkingVisible(visible) {
      store.setWorkingMessage(store.getState().workingMessage, visible);
    },

    setWorkingIndicator(indicatorOptions) {
      workingIndicator = indicatorOptions;
      tui.requestRender();
    },

    setHiddenThinkingLabel(label) {
      store.setHiddenThinkingLabel(label);
    },

    setWidget(
      key: string,
      content: string[] | ((tui: ShimTUI, theme: Theme) => DisposableComponent) | undefined,
      widgetOptions?: ExtensionWidgetOptions,
    ) {
      const existing = widgetDisposables.get(key);
      if (existing) {
        widgetDisposables.delete(key);
        existing.dispose?.();
      }

      if (content === undefined) {
        store.removeWidget(key);
        return;
      }

      const placement = widgetOptions?.placement ?? "aboveEditor";
      if (Array.isArray(content)) {
        store.setWidget({
          key,
          placement,
          lines: [...content],
        });
        return;
      }

      const component = content(tui, currentTheme);
      widgetDisposables.set(key, component);
      store.setWidget({
        key,
        placement,
        component,
      });
      tui.requestRender();
    },

    setFooter(factory) {
      if (footerComponent) {
        footerComponent.dispose?.();
        footerComponent = null;
      }
      if (!factory) {
        store.setFooterComponent(null);
        return;
      }
      footerComponent = factory(tui, currentTheme, footerData);
      store.setFooterComponent(footerComponent);
      tui.requestRender();
    },

    setHeader(factory) {
      if (headerComponent) {
        headerComponent.dispose?.();
        headerComponent = null;
      }
      if (!factory) {
        store.setHeaderComponent(null);
        return;
      }
      headerComponent = factory(tui, currentTheme);
      store.setHeaderComponent(headerComponent);
      tui.requestRender();
    },

    setTitle(title) {
      store.setSessionInfo({ title });
      tui.terminal.setTitle(title);
    },

    async custom<T>(
      factory: (
        tui: ShimTUI,
        theme: Theme,
        kb: PiKeybindingsManagerType,
        done: (result: T) => void,
      ) => DisposableComponent | Promise<DisposableComponent>,
      customOptions?: {
        overlay?: boolean;
        overlayOptions?: OverlayOptions | (() => OverlayOptions);
        onHandle?: (handle: OverlayHandle) => void;
        blocked?: {
          kind: NonNullable<ProgramStatus["kind"]>;
          message: string;
        };
      },
    ): Promise<T> {
      const prevBlocked = blockedStatus;
      if (customOptions?.blocked) {
        setBlockedStatus(customOptions.blocked);
      }

      let settled = false;
      let handle: OverlayHandle | null = null;
      let component: DisposableComponent | null = null;
      let resolveResult!: (value: T) => void;
      const resultPromise = new Promise<T>((resolve) => {
        resolveResult = resolve;
      });

      const done = (result: T): void => {
        if (settled) {
          return;
        }
        settled = true;
        handle?.hide();
        handle = null;
        if (component) {
          component.dispose?.();
          component = null;
        }
        if (customOptions?.blocked) {
          setBlockedStatus(prevBlocked);
        }
        tui.requestRender();
        resolveResult(result);
      };

      try {
        component = await factory(tui, currentTheme, keybindings, done);
      } catch (error) {
        if (customOptions?.blocked) {
          setBlockedStatus(prevBlocked);
        }
        throw error;
      }

      if (settled) {
        component.dispose?.();
        component = null;
        return resultPromise;
      }

      const resolvedOverlayOptions: OverlayOptions = customOptions?.overlay
        ? typeof customOptions.overlayOptions === "function"
          ? customOptions.overlayOptions()
          : (customOptions.overlayOptions ?? {})
        : {
            width: "100%",
            anchor: "bottom-center",
          };

      handle = tui.showOverlay(component, resolvedOverlayOptions);
      if (customOptions?.overlay) {
        customOptions.onHandle?.(handle);
      }

      return resultPromise;
    },

    pasteToEditor(text) {
      if (customEditorInstance?.handleInput) {
        customEditorInstance.handleInput(`\x1b[200~${text}\x1b[201~`);
        const nextText = customEditorInstance.getText?.();
        if (typeof nextText === "string") {
          store.setEditorText(nextText);
        }
        tui.requestRender();
        return;
      }
      store.setEditorText(`${store.getState().editorText}${text}`);
    },

    setEditorText(text) {
      if (customEditorInstance?.setText) {
        customEditorInstance.setText(text);
      }
      store.setEditorText(text);
    },

    getEditorText() {
      if (customEditorInstance?.getText) {
        return customEditorInstance.getText();
      }
      return store.getState().editorText;
    },

    addAutocompleteProvider(factory) {
      autocompleteProviders.push(factory);
    },

    setEditorComponent(factory) {
      stopLivePolling();
      if (customEditorInstance) {
        customEditorInstance.dispose?.();
        customEditorInstance = null;
      }
      const wasLive = customEditorLiveDetected;
      customEditorLiveDetected = false;
      customEditorFactory = factory;

      if (!factory) {
        store.setCustomEditor(null);
        if (wasLive) {
          store.updateLiveState({ active: false });
        }
        tui.requestRender();
        return;
      }

      const editor = factory(tui, buildEditorTheme(), keybindings) as EditorComponent & {
        dispose?(): void;
      };
      customEditorInstance = editor;
      store.setCustomEditor(editor);

      // Sync once immediately and poll while mounted so LiveVisualizer stays in sync.
      syncCustomEditorTelemetry();
      const pollMs = options.livePollIntervalMs ?? 120;
      if (pollMs > 0) {
        livePollTimer = setInterval(() => {
          syncCustomEditorTelemetry();
        }, pollMs);
      }
      tui.requestRender();
    },

    getEditorComponent() {
      return customEditorFactory;
    },

    get theme(): Theme {
      return currentTheme;
    },

    getAllThemes() {
      return Array.from(themeMap.values()).map((entry) => ({
        name: entry.name ?? "unnamed",
        path: entry.sourcePath,
      }));
    },

    getTheme(name) {
      return themeMap.get(name);
    },

    setTheme(themeOrName) {
      if (typeof themeOrName === "string") {
        const found = themeMap.get(themeOrName);
        if (!found) {
          return { success: false, error: `Theme "${themeOrName}" not found` };
        }
        currentTheme = found;
      } else {
        currentTheme = themeOrName;
        if (themeOrName.name) {
          themeMap.set(themeOrName.name, themeOrName);
        }
      }
      options.onThemeChange?.(currentTheme);
      tui.invalidate();
      tui.requestRender(true);
      return { success: true };
    },

    getToolsExpanded() {
      return store.getState().toolsExpanded;
    },

    setToolsExpanded(expanded) {
      store.setToolsExpanded(expanded);
    },

    resolveDialog(value) {
      if (!activeDialog) {
        store.setDialog(null);
        return;
      }
      activeDialog.finish(value);
    },

    syncCustomEditorTelemetry,

    getAutocompleteProviders() {
      return autocompleteProviders;
    },

    getWorkingIndicator() {
      return workingIndicator;
    },

    getBlockedStatus() {
      return blockedStatus;
    },

    dispose() {
      stopLivePolling();
      unsubStoreBranch();
      if (activeDialog) {
        activeDialog.cancel();
      }
      for (const component of widgetDisposables.values()) {
        component.dispose?.();
      }
      widgetDisposables.clear();
      if (headerComponent) {
        headerComponent.dispose?.();
        headerComponent = null;
      }
      if (footerComponent) {
        footerComponent.dispose?.();
        footerComponent = null;
      }
      if (customEditorInstance) {
        customEditorInstance.dispose?.();
        customEditorInstance = null;
      }
      for (const unsub of [...terminalInputUnsubs]) {
        unsub();
      }
      terminalInputUnsubs.clear();
      branchListeners.clear();
    },
  };

  return ui;
}
