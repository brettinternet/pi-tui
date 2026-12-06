import { basename } from "node:path";
import { createSpring, type Key, type Rect, type Spring } from "tui";
import { tuiKeyToRawInput, tuiMouseToPiMouse } from "../../bridge/input-adapter.ts";
import { ComposerEditor } from "../../runtime/composer-editor.ts";
import type { AppState, Skin, SkinActions, SkinRenderContext } from "../../state/types.ts";
import {
  type AutocompleteDropdownHits,
  type DialogModalHits,
  ExplorerExeApp,
  type ExplorerExeHits,
  type OverlayHit,
  type PiExeHits,
  renderAutocompleteDropdown,
  renderDefragOverlay,
  renderDialogModal,
  renderExtensionOverlays,
  renderFlyingFilesOverlay,
  renderMiniBsodBadge,
  renderPaletteModal,
  renderPiExeContent,
  TaskMgrApp,
  VoiceExeApp,
  type VoiceExeHits,
} from "./apps.ts";
import {
  type DesktopIconHit,
  type DesktopIconId,
  DesktopStarfield,
  drawBevelBox,
  drawDesktopBackground,
  drawDesktopIcons,
  drawDropShadow,
  drawStartMenu,
  drawTaskbar,
  drawTitlebar,
  START_MENU_ITEMS,
  type StartMenuHits,
  type TaskbarHits,
  type TaskbarWindowEntry,
} from "./chrome.ts";
import { type ClippyHits, type ClippyMenuAction, Win95Clippy } from "./clippy.ts";
import { pointInRect, WIN95 } from "./palette.ts";
import { type ManagedWindow, type Win95WindowId, Win95WindowManager } from "./window-manager.ts";

export {
  CLIPPY_SPRITE_SIZE,
  type ClippyFrameOptions,
  type ClippyPose,
  type EyeDirection,
  getClippySprite,
} from "../../assets/clippy-sprites.ts";
export { WIN95 } from "./palette.ts";
export { type ManagedWindow, type Win95WindowId, Win95WindowManager } from "./window-manager.ts";

const FLYING_FILES_THRESHOLD_MS = 1500;
const BSOD_FLASH_MS = 1800;
const IDLE_SCREENSAVER_MS = 45_000;

/**
 * Create the Retro "Pi 95" Windows 95/98 desktop skin with draggable windows,
 * animated Clippy, Voice.exe, TaskMgr.exe, Explorer.exe, Flying Files, and Disk Defragmenter.
 */
export function createWin95Skin(): Skin {
  const wm = new Win95WindowManager();
  const clippy = new Win95Clippy();
  const voiceApp = new VoiceExeApp();
  const taskMgrApp = new TaskMgrApp();
  const explorerApp = new ExplorerExeApp();
  const fallbackEditor = new ComposerEditor();
  const starfield = new DesktopStarfield(48);

  // Error shake spring (horizontal cell offset for PI.EXE)
  const shakeSpring: Spring = createSpring(0, { stiffness: 420, damping: 14, precision: 0.05 });

  let startMenuOpen = false;
  let startMenuIndex = 0;
  let paletteWasOpen = false;
  let paletteQuery = "";
  let paletteIndex = 0;
  let screensaverEnabled = false;
  let selectedDesktopIcon: DesktopIconId | null = null;
  let transcriptScrollFromBottom = 0;

  // Transition trackers
  let prevLiveActive = false;
  let voiceAutoOpened = false;
  let prevErrorAt: number | undefined;
  let prevRetryActive = false;
  let bsodUntilTime = 0;
  let bsodMessage = "";
  let lastActivityTime = 0;
  let lastFrameTime = 0;
  let lastDesktopRect: Rect = { x: 0, y: 0, columns: 80, rows: 22 };

  // Latest rendered hitboxes for mouse interaction
  let desktopIconHits: DesktopIconHit[] = [];
  let taskbarHits: TaskbarHits | null = null;
  let startMenuHits: StartMenuHits | null = null;
  let piHits: PiExeHits | null = null;
  let autocompleteHits: AutocompleteDropdownHits | null = null;
  let voiceHits: VoiceExeHits | null = null;
  let explorerHits: ExplorerExeHits | null = null;
  let clippyHits: ClippyHits | null = null;
  let dialogHits: DialogModalHits | null = null;
  let overlayHits: OverlayHit[] = [];

  function triggerErrorShake(message: string): void {
    shakeSpring.set(3);
    shakeSpring.to(0);
    bsodUntilTime = lastFrameTime + BSOD_FLASH_MS;
    bsodMessage = message || "An unexpected error occurred in PI.EXE";
  }

  function activateDesktopIcon(
    id: DesktopIconId,
    state: Readonly<AppState>,
    actions: SkinActions,
  ): void {
    switch (id) {
      case "repo":
        explorerApp.syncRoot(state.cwd);
        wm.setWindowTitle("explorer", explorerApp.getTitle());
        wm.focusWindow("explorer", true);
        break;
      case "sessions":
        actions.executeCommand("/resume");
        break;
      case "voice":
        wm.focusWindow("voice", true);
        break;
      case "taskmgr":
        wm.focusWindow("taskmgr", true);
        break;
      case "recycle":
        actions.executeCommand("/compact");
        break;
    }
  }

  function insertMentionIntoComposer(
    mention: string,
    state: Readonly<AppState>,
    actions: SkinActions,
  ): void {
    const cur = state.editorText;
    const spacer = cur.length > 0 && !/\s$/.test(cur) ? " " : "";
    const next = `${cur}${spacer}${mention} `;
    actions.setEditorText(next, next.length);
    wm.focusWindow("pi", false);
  }

  function activateClippyMenuAction(actionId: ClippyMenuAction, actions: SkinActions): void {
    clippy.closeMenu();
    switch (actionId) {
      case "model":
        actions.executeCommand("/model");
        break;
      case "resume":
        actions.executeCommand("/resume");
        break;
      case "live":
        actions.executeCommand("/live");
        break;
      case "compact":
        actions.executeCommand("/compact");
        break;
      case "modern":
        actions.switchSkin("modern");
        break;
      case "hide":
        if (actions.toggleClippy) {
          actions.toggleClippy();
        } else {
          actions.executeCommand("/clippy");
        }
        break;
    }
  }

  function activateStartMenuItem(id: string, actions: SkinActions): void {
    startMenuOpen = false;
    switch (id) {
      case "model":
        actions.executeCommand("/model");
        break;
      case "resume":
        actions.executeCommand("/resume");
        break;
      case "tree":
        actions.executeCommand("/tree");
        break;
      case "compact":
        actions.executeCommand("/compact");
        break;
      case "live":
        actions.executeCommand("/live");
        wm.focusWindow("voice", true);
        break;
      case "voice":
        wm.focusWindow("voice", true);
        break;
      case "taskmgr":
        wm.focusWindow("taskmgr", true);
        break;
      case "clippy":
        if (actions.toggleClippy) {
          actions.toggleClippy();
        } else {
          actions.executeCommand("/clippy");
        }
        break;
      case "screensaver":
        screensaverEnabled = !screensaverEnabled;
        break;
      case "skin-modern":
        actions.switchSkin("modern");
        break;
      case "quit":
        actions.quit();
        break;
    }
  }

  function handleMenuBarClick(menuId: string, actions: SkinActions): void {
    switch (menuId) {
      case "file":
        startMenuOpen = !startMenuOpen;
        break;
      case "edit":
        actions.toggleToolsExpanded();
        break;
      case "view":
        wm.focusWindow("taskmgr", true);
        break;
      case "tools":
        wm.focusWindow("voice", true);
        break;
      case "skin":
        actions.switchSkin("modern");
        break;
      case "help":
        if (actions.toggleClippy) {
          actions.toggleClippy();
        }
        break;
    }
  }

  function renderWindowFrame(
    ctx: SkinRenderContext,
    win: ManagedWindow,
    desktop: Rect,
    isActive: boolean,
    shakeOffsetX: number,
  ): void {
    const { frame, state } = ctx;
    const drawRect: Rect =
      win.id === "pi" && shakeOffsetX !== 0
        ? { ...win.rect, x: Math.max(desktop.x, win.rect.x + shakeOffsetX) }
        : win.rect;

    if (!win.maximized) {
      drawDropShadow(frame, drawRect, desktop);
    }

    drawBevelBox(frame, drawRect, {
      sunken: false,
      fillBg: WIN95.face,
      fillFg: WIN95.text,
    });

    const titleRect: Rect = {
      x: drawRect.x + 1,
      y: drawRect.y + 1,
      columns: Math.max(1, drawRect.columns - 2),
      rows: 1,
    };
    const tHits = drawTitlebar(frame, titleRect, win.title, {
      active: isActive,
      icon: win.icon,
      minimizable: true,
      maximizable: true,
      maximized: win.maximized,
      closable: win.closable,
    });
    wm.setTitlebarHits(win.id, tHits);

    const contentRect: Rect = {
      x: drawRect.x + 1,
      y: drawRect.y + 2,
      columns: Math.max(1, drawRect.columns - 2),
      rows: Math.max(1, drawRect.rows - 3),
    };

    switch (win.id) {
      case "pi":
        piHits = renderPiExeContent(
          frame,
          contentRect,
          state,
          transcriptScrollFromBottom,
          isActive && !startMenuOpen,
        );
        break;
      case "voice":
        voiceHits = voiceApp.render(frame, contentRect, state);
        break;
      case "taskmgr":
        taskMgrApp.render(frame, contentRect, state);
        break;
      case "explorer":
        wm.setWindowTitle("explorer", explorerApp.getTitle());
        explorerHits = explorerApp.render(frame, contentRect, state);
        break;
    }
  }

  function handleMouseKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean {
    const mouse = key.mouse;
    if (!mouse) {
      return false;
    }
    const { x, y, action, button } = mouse;

    // 1. Continue active drags first
    if (action === "drag") {
      if (clippy.isDragging()) {
        clippy.updateDrag(x, y, lastDesktopRect);
        return true;
      }
      if (wm.isDragging()) {
        wm.updateDrag(x, y, lastDesktopRect);
        return true;
      }
      return false;
    }

    if (action === "release") {
      const clippyRelease = clippy.endDrag();
      if (clippyRelease.dragged) {
        if (clippyRelease.wasClick && state.dialog?.kind !== "confirm") {
          clippy.toggleMenu();
        }
        return true;
      }
      if (wm.endDrag()) {
        return true;
      }
      return false;
    }

    if (action === "move") {
      return false;
    }

    // 2. Wheel scrolling on PI.EXE transcript or Explorer.exe file list
    if (action === "scroll-up" || action === "scroll-down") {
      if (explorerHits && pointInRect(x, y, explorerHits.listRect)) {
        explorerApp.scrollBy(action === "scroll-up" ? -3 : 3);
        return true;
      }
      if (piHits && pointInRect(x, y, piHits.transcriptRect)) {
        const delta = action === "scroll-up" ? 3 : -3;
        transcriptScrollFromBottom = Math.max(0, transcriptScrollFromBottom + delta);
        return true;
      }
      return false;
    }

    if (action !== "press" || button !== "left") {
      return false;
    }

    // 3. Forward clicks inside visible bridged Pi overlays
    for (let i = overlayHits.length - 1; i >= 0; i--) {
      const hit = overlayHits[i];
      if (hit && pointInRect(x, y, hit.contentRect)) {
        const overlay = state.overlays.find((o) => o.id === hit.id);
        if (overlay) {
          actions.forwardMouseToPi(
            tuiMouseToPiMouse(mouse, hit.contentRect, { clickCount: 1 }),
            overlay.component,
          );
          return true;
        }
      }
    }

    // 4. Clippy confirm buttons, interactive quick-action menu & sprite drag/click
    if (clippyHits) {
      if (state.dialog?.kind === "confirm") {
        if (pointInRect(x, y, clippyHits.approveButton)) {
          actions.resolveDialog(true);
          return true;
        }
        if (pointInRect(x, y, clippyHits.denyButton)) {
          actions.resolveDialog(false);
          return true;
        }
      }
      for (const item of clippyHits.menuItems) {
        if (pointInRect(x, y, item.rect)) {
          activateClippyMenuAction(item.id, actions);
          return true;
        }
      }
      if (clippy.startDrag(x, y)) {
        return true;
      }
      if (clippy.isMenuOpen() && !pointInRect(x, y, clippyHits.bubbleRect)) {
        clippy.closeMenu();
      }
    }

    // 5. Native dialog modal clicks
    if (state.dialog && dialogHits) {
      if (state.dialog.kind === "confirm") {
        if (pointInRect(x, y, dialogHits.confirmButton)) {
          actions.resolveDialog(true);
          return true;
        }
        if (pointInRect(x, y, dialogHits.cancelButton)) {
          actions.resolveDialog(false);
          return true;
        }
      } else if (state.dialog.kind === "select") {
        for (const row of dialogHits.optionRows) {
          if (pointInRect(x, y, row.rect)) {
            actions.resolveDialog(state.dialog.options[row.index]);
            return true;
          }
        }
      } else if (state.dialog.kind === "input" || state.dialog.kind === "editor") {
        if (pointInRect(x, y, dialogHits.confirmButton)) {
          actions.resolveDialog(state.dialog.value);
          return true;
        }
        if (pointInRect(x, y, dialogHits.cancelButton)) {
          actions.resolveDialog(undefined);
          return true;
        }
      }
      if (pointInRect(x, y, dialogHits.modalRect)) {
        return true;
      }
    }

    // 5b. Autocomplete dropdown clicks
    if (autocompleteHits) {
      for (const row of autocompleteHits.rows) {
        if (pointInRect(x, y, row.rect)) {
          actions.selectAutocomplete?.(row.index);
          return true;
        }
      }
      if (pointInRect(x, y, autocompleteHits.boxRect)) {
        return true;
      }
    }

    // 6. Start Menu clicks
    if (startMenuOpen && startMenuHits) {
      for (const item of startMenuHits.items) {
        if (pointInRect(x, y, item.rect)) {
          startMenuIndex = item.index;
          activateStartMenuItem(item.id, actions);
          return true;
        }
      }
      if (pointInRect(x, y, startMenuHits.menuRect)) {
        return true;
      }
      // Click outside Start Menu closes it unless it's the Start button itself (handled below)
      if (!taskbarHits || !pointInRect(x, y, taskbarHits.startButton)) {
        startMenuOpen = false;
      }
    }

    // 7. Taskbar clicks
    if (taskbarHits) {
      if (pointInRect(x, y, taskbarHits.startButton)) {
        startMenuOpen = !startMenuOpen;
        return true;
      }
      for (const btn of taskbarHits.windowButtons) {
        if (pointInRect(x, y, btn.rect)) {
          startMenuOpen = false;
          wm.toggleFromTaskbar(btn.id as Win95WindowId);
          return true;
        }
      }
      if (pointInRect(x, y, taskbarHits.trayMic)) {
        wm.focusWindow("voice", true);
        return true;
      }
    }

    // 8. Window stack clicks (topmost first)
    const winHit = wm.hitTest(x, y);
    if (winHit.kind !== "none") {
      selectedDesktopIcon = null;
      switch (winHit.kind) {
        case "minimize":
          wm.minimizeWindow(winHit.id);
          return true;
        case "maximize":
          wm.toggleMaximize(winHit.id, lastDesktopRect);
          return true;
        case "close":
          wm.closeWindow(winHit.id);
          return true;
        case "titlebar":
          wm.startDrag(winHit.id, x, y);
          return true;
        case "body": {
          wm.focusWindow(winHit.id, false);
          if (winHit.id === "pi" && piHits) {
            for (const m of piHits.menuItems) {
              if (pointInRect(x, y, m.rect)) {
                handleMenuBarClick(m.id, actions);
                return true;
              }
            }
            if (pointInRect(x, y, piHits.sendButton)) {
              const isBusy =
                state.phase === "thinking" || state.phase === "streaming" || state.phase === "tool";
              if (isBusy) {
                actions.abort();
              } else if (state.editorText.trim().length > 0) {
                const textVal = state.editorText.trim();
                actions.setEditorText("");
                if (textVal.startsWith("/")) {
                  actions.executeCommand(textVal);
                } else {
                  actions.submitPrompt(textVal);
                }
              }
              return true;
            }
          }
          if (winHit.id === "voice" && voiceHits) {
            if (pointInRect(x, y, voiceHits.recButton)) {
              if (actions.startLive) {
                actions.startLive();
              } else {
                actions.executeCommand("/live");
              }
              return true;
            }
            if (pointInRect(x, y, voiceHits.muteButton)) {
              if (actions.toggleLiveMute) {
                actions.toggleLiveMute();
              }
              return true;
            }
            if (pointInRect(x, y, voiceHits.stopButton)) {
              if (actions.stopLive) {
                actions.stopLive();
              }
              return true;
            }
          }
          if (winHit.id === "explorer" && explorerHits) {
            if (pointInRect(x, y, explorerHits.upButton)) {
              explorerApp.goUp();
              wm.setWindowTitle("explorer", explorerApp.getTitle());
              return true;
            }
            for (const row of explorerHits.rows) {
              if (pointInRect(x, y, row.rect)) {
                const outcome = explorerApp.activateIndex(row.index);
                if (outcome?.kind === "navigated") {
                  wm.setWindowTitle("explorer", explorerApp.getTitle());
                } else if (outcome?.kind === "insertFile") {
                  insertMentionIntoComposer(outcome.mention, state, actions);
                }
                return true;
              }
            }
          }
          return true;
        }
      }
    }

    // 9. Desktop icons (single click highlights & opens immediately for crisp TUI ergonomics)
    for (const icon of desktopIconHits) {
      if (pointInRect(x, y, icon.rect)) {
        selectedDesktopIcon = icon.id;
        activateDesktopIcon(icon.id, state, actions);
        return true;
      }
    }

    selectedDesktopIcon = null;
    return false;
  }

  return {
    id: "win95",
    name: "Pi 95",

    onActivate() {
      clippy.resetEntrance(lastFrameTime);
      lastActivityTime = lastFrameTime;
    },

    render(ctx: SkinRenderContext) {
      const { frame, state } = ctx;
      lastFrameTime = frame.time;

      // Auto-open Voice.exe when pi-live becomes active, and restore PI.EXE when it stops
      if (state.live.active && !prevLiveActive) {
        voiceAutoOpened = !wm.getOpenWindows().some((w) => w.id === "voice");
        wm.focusWindow("voice", true);
      } else if (!state.live.active && prevLiveActive) {
        if (voiceAutoOpened) {
          wm.closeWindow("voice");
          voiceAutoOpened = false;
        }
        wm.focusWindow("pi", false);
      }
      prevLiveActive = state.live.active;

      // Trigger spring-damped error shake + Mini-BSOD flash on fresh error or retry
      if (state.lastErrorAt !== undefined && state.lastErrorAt !== prevErrorAt) {
        prevErrorAt = state.lastErrorAt;
        triggerErrorShake(state.lastError ?? "Fatal error in PI.EXE");
      }
      if (state.retry.active && !prevRetryActive) {
        triggerErrorShake(
          state.retry.errorMessage ?? `Retry ${state.retry.attempt}/${state.retry.maxAttempts}...`,
        );
      }
      prevRetryActive = state.retry.active;

      const taskbarHeight = frame.rect.rows >= 14 ? 2 : 1;
      const desktopRect: Rect = {
        x: frame.rect.x,
        y: frame.rect.y,
        columns: frame.rect.columns,
        rows: Math.max(1, frame.rect.rows - taskbarHeight),
      };
      const taskbarRect: Rect = {
        x: frame.rect.x,
        y: frame.rect.y + desktopRect.rows,
        columns: frame.rect.columns,
        rows: taskbarHeight,
      };
      lastDesktopRect = desktopRect;

      wm.syncDesktopBounds(desktopRect);

      // 1. Teal desktop + optional Starfield screensaver
      const idleAutoScreensaver =
        state.phase === "idle" &&
        !state.live.active &&
        frame.time - lastActivityTime > IDLE_SCREENSAVER_MS;
      drawDesktopBackground(
        frame,
        desktopRect,
        starfield,
        screensaverEnabled || idleAutoScreensaver,
      );

      // 2. Left-column clickable desktop icons (top folder shows CWD name)
      const cwdIconLabel = basename(state.cwd) || "CWD";
      desktopIconHits = drawDesktopIcons(frame, desktopRect, selectedDesktopIcon, cwdIconLabel);

      // 3. Visible windows sorted back-to-front by zIndex
      const shakeOffsetX = Math.round(shakeSpring.update(frame));
      const visibleWindows = wm.getVisibleWindows();
      const activeWin = wm.getActiveWindow();

      piHits = null;
      voiceHits = null;
      explorerHits = null;
      for (const win of visibleWindows) {
        renderWindowFrame(ctx, win, desktopRect, activeWin?.id === win.id, shakeOffsetX);
      }

      // 4. Wireframe zoom animations on minimize/restore
      wm.renderZoomAnimations(frame);

      // 5. Flying Files overlay if any tool runs > 1.5s
      const nowMs = Date.now();
      const longTool = state.activeTools.find(
        (t) => t.status === "running" && nowMs - t.startedAt >= FLYING_FILES_THRESHOLD_MS,
      );
      if (longTool && !state.compaction.active) {
        renderFlyingFilesOverlay(frame, desktopRect, longTool);
      }

      // 6. Disk Defragmenter overlay during compaction
      if (state.compaction.active) {
        renderDefragOverlay(frame, desktopRect, state);
      }

      // 7. Mini-BSOD flash badge on fresh errors
      if (frame.time < bsodUntilTime && bsodMessage.length > 0) {
        renderMiniBsodBadge(frame, desktopRect, bsodMessage);
        frame.animate();
      }

      // 8. Bridged Pi extension overlays & native dialog modals & command palette
      overlayHits = renderExtensionOverlays(frame, desktopRect, state);
      dialogHits = state.dialog ? renderDialogModal(frame, desktopRect, state.dialog) : null;
      if (state.palette.open && !paletteWasOpen) {
        paletteWasOpen = true;
        paletteQuery = state.palette.query;
        paletteIndex = state.palette.selectedIndex;
      } else if (!state.palette.open) {
        paletteWasOpen = false;
      }
      renderPaletteModal(frame, desktopRect, state, paletteQuery, paletteIndex);

      // 8b. Slash-command autocomplete dropdown above PI.EXE composer
      const activePiHits = piHits as PiExeHits | null;
      autocompleteHits =
        activePiHits &&
        state.autocomplete.open &&
        activeWin?.id === "pi" &&
        !state.palette.open &&
        !state.dialog &&
        state.overlays.length === 0 &&
        !state.live.active &&
        !state.customEditor
          ? renderAutocompleteDropdown(frame, activePiHits.composerRect, desktopRect, state)
          : null;

      // 9. Floating animated Clippy + pale-yellow speech bubble (always visible above windows)
      clippyHits = clippy.render(frame, desktopRect, state);

      // 10. Pinned bottom Taskbar
      const openWinEntries: TaskbarWindowEntry[] = wm.getOpenWindows().map((w) => ({
        id: w.id,
        title:
          w.id === "pi"
            ? "PI.EXE"
            : w.id === "voice"
              ? "Voice.exe"
              : w.id === "explorer"
                ? "Explorer"
                : "TaskMgr.exe",
        icon: w.icon,
        minimized: w.minimized,
        active: activeWin?.id === w.id,
      }));
      taskbarHits = drawTaskbar(frame, taskbarRect, openWinEntries, startMenuOpen, state);
      wm.setTaskbarButtonRects(taskbarHits.windowButtons);

      // 11. Cascading Start Menu above [⊞ Start]
      startMenuHits = startMenuOpen
        ? drawStartMenu(frame, taskbarRect.y, START_MENU_ITEMS, startMenuIndex)
        : null;
    },

    handleKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean {
      lastActivityTime = lastFrameTime;

      if (key.name === "mouse") {
        return handleMouseKey(key, state, actions);
      }

      if (key.event === "release") {
        return false;
      }

      // Global Alt+Tab cycles windows
      if (key.alt && key.name === "tab") {
        startMenuOpen = false;
        wm.cycleWindows();
        return true;
      }

      // F10 toggles Start Menu
      if (key.name === "f10") {
        startMenuOpen = !startMenuOpen;
        return true;
      }

      // Alt+K always opens command palette; Ctrl+K opens palette when composer is empty
      if (
        (key.alt && key.base === "k") ||
        (key.ctrl && key.base === "k" && state.editorText.length === 0)
      ) {
        startMenuOpen = false;
        clippy.closeMenu();
        actions.openPalette();
        return true;
      }

      if (key.name === "escape" && clippy.isMenuOpen()) {
        clippy.closeMenu();
        return true;
      }

      // 0. Command Palette ("Run Command...") keyboard navigation
      if (state.palette.open) {
        if (!paletteWasOpen) {
          paletteWasOpen = true;
          paletteQuery = state.palette.query;
          paletteIndex = state.palette.selectedIndex;
        }
        const queryLower = paletteQuery.toLowerCase();
        const filtered = state.palette.items.filter(
          (item) =>
            queryLower.length === 0 ||
            item.label.toLowerCase().includes(queryLower) ||
            (item.description?.toLowerCase().includes(queryLower) ?? false),
        );
        if (key.name === "escape") {
          actions.closePalette();
          return true;
        }
        if (key.name === "up" || (key.ctrl && key.base === "p")) {
          paletteIndex = Math.max(0, paletteIndex - 1);
          return true;
        }
        if (key.name === "down" || (key.ctrl && key.base === "n")) {
          paletteIndex = Math.min(Math.max(0, filtered.length - 1), paletteIndex + 1);
          return true;
        }
        if (key.name === "enter") {
          const item = filtered[Math.min(paletteIndex, Math.max(0, filtered.length - 1))];
          actions.closePalette();
          item?.action();
          return true;
        }
        if (key.name === "backspace") {
          paletteQuery = paletteQuery.slice(0, -1);
          paletteIndex = 0;
          return true;
        }
        if (key.name === "char" && !key.ctrl && !key.alt) {
          const ch = key.text.length > 0 ? key.text : key.base === "space" ? " " : "";
          if (ch.length > 0) {
            paletteQuery += ch;
            paletteIndex = 0;
            return true;
          }
        }
        return true;
      }

      // 1. Start Menu keyboard navigation
      if (startMenuOpen) {
        if (key.name === "escape") {
          startMenuOpen = false;
          return true;
        }
        if (key.name === "up") {
          startMenuIndex = (startMenuIndex - 1 + START_MENU_ITEMS.length) % START_MENU_ITEMS.length;
          return true;
        }
        if (key.name === "down") {
          startMenuIndex = (startMenuIndex + 1) % START_MENU_ITEMS.length;
          return true;
        }
        if (key.name === "enter") {
          const item = START_MENU_ITEMS[startMenuIndex];
          if (item) {
            activateStartMenuItem(item.id, actions);
          }
          return true;
        }
        return false;
      }

      // 2. Capturing bridged Pi extension overlays receive forwarded raw input
      const hasCapturingOverlay = state.overlays.some((o) => !o.hidden && !o.nonCapturing);
      if (hasCapturingOverlay) {
        const raw = tuiKeyToRawInput(key);
        if (raw !== null) {
          actions.forwardInputToPi(raw);
          return true;
        }
        return false;
      }

      // 3. Native dialog modals
      if (state.dialog) {
        if (key.name === "escape") {
          actions.resolveDialog(state.dialog.kind === "confirm" ? false : undefined);
          return true;
        }
        if (state.dialog.kind === "confirm") {
          if (key.name === "enter" || key.base === "y") {
            actions.resolveDialog(
              key.base === "y" ? true : state.dialog.selectedButton === "confirm",
            );
            return true;
          }
          if (key.base === "n") {
            actions.resolveDialog(false);
            return true;
          }
        }
        if (state.dialog.kind === "select" && key.name === "enter") {
          actions.resolveDialog(state.dialog.options[state.dialog.selectedIndex]);
          return true;
        }
        if (
          (state.dialog.kind === "input" || state.dialog.kind === "editor") &&
          key.name === "enter"
        ) {
          actions.resolveDialog(state.dialog.value);
          return true;
        }
        return false;
      }

      // 4. Bridged customEditor forwarding when PI.EXE is active
      const activeWin = wm.getActiveWindow();
      if (activeWin?.id === "pi" && state.customEditor) {
        const raw = tuiKeyToRawInput(key);
        if (raw !== null) {
          actions.forwardInputToPi(raw);
          return true;
        }
      }

      // 5b. Explorer.exe keyboard navigation
      if (activeWin?.id === "explorer") {
        if (key.name === "escape") {
          wm.closeWindow("explorer");
          wm.focusWindow("pi", false);
          return true;
        }
        if (key.name === "up" || (key.ctrl && key.base === "p")) {
          explorerApp.moveSelection(-1);
          return true;
        }
        if (key.name === "down" || (key.ctrl && key.base === "n")) {
          explorerApp.moveSelection(1);
          return true;
        }
        if (key.name === "backspace") {
          explorerApp.goUp();
          wm.setWindowTitle("explorer", explorerApp.getTitle());
          return true;
        }
        if (key.name === "enter") {
          const outcome = explorerApp.activateSelected();
          if (outcome?.kind === "navigated") {
            wm.setWindowTitle("explorer", explorerApp.getTitle());
          } else if (outcome?.kind === "insertFile") {
            insertMentionIntoComposer(outcome.mention, state, actions);
          }
          return true;
        }
        return false;
      }

      // 6. PI.EXE composer (shared full readline editing) & transcript navigation
      if (activeWin?.id === "pi") {
        if (key.name === "pageup") {
          transcriptScrollFromBottom += 6;
          return true;
        }
        if (key.name === "pagedown") {
          transcriptScrollFromBottom = Math.max(0, transcriptScrollFromBottom - 6);
          return true;
        }
        if (key.name === "escape") {
          const isBusy =
            state.phase === "thinking" || state.phase === "streaming" || state.phase === "tool";
          if (isBusy) {
            actions.abort();
            return true;
          }
          return false;
        }
        if (key.name === "enter" && !key.shift && !key.alt && !key.ctrl) {
          transcriptScrollFromBottom = 0;
        }
        if (actions.editComposerKey) {
          return actions.editComposerKey(key);
        }
        const res = fallbackEditor.handleKey(key, state.editorText, state.editorCursor);
        if (res.handled) {
          if (res.submitted) {
            actions.setEditorText("", 0);
            if (res.submitted.startsWith("/")) {
              actions.executeCommand(res.submitted);
            } else {
              actions.submitPrompt(res.submitted);
            }
          } else if (res.textChanged || res.cursorChanged) {
            actions.setEditorText(res.text, res.cursor);
          }
          return true;
        }
      }

      return false;
    },
  };
}
