import { type Frame, type Key, matchesShortcut, paint, split } from "tui";
import { tuiKeyToRawInput } from "../../bridge/input-adapter.ts";
import type { AppState, Skin, SkinActions, SkinRenderContext } from "../../state/types.ts";
import {
  createAutocompletePopup,
  createComposerController,
  createInspectorDrawer,
  createModalController,
  createPaletteController,
  createTelemetryFooter,
  createToastStack,
  type HeaderHitTargets,
  renderHeader,
} from "./chrome.ts";
import { createAuroraRibbon } from "./ribbon.ts";
import { createPhaseAccentController, MODERN_PALETTE, rectContains } from "./theme.ts";
import { createTranscriptView } from "./transcript.ts";
import { createVoiceSurface, VOICE_SURFACE_ROWS, type VoiceHitTargets } from "./voice.ts";

/** Create the Modern "Kinetic Craft" animated skin. */
export function createModernSkin(): Skin {
  const accentController = createPhaseAccentController("idle");
  const ribbon = createAuroraRibbon();
  const voice = createVoiceSurface();
  const transcript = createTranscriptView();
  const drawer = createInspectorDrawer();
  const footer = createTelemetryFooter();
  const composer = createComposerController();
  const autocompletePopup = createAutocompletePopup();
  const palette = createPaletteController();
  const modals = createModalController();
  const toasts = createToastStack();

  let lastFrame: Frame | null = null;
  let headerHits: HeaderHitTargets = { skinChipRect: null, drawerChipRect: null };
  let voiceHits: VoiceHitTargets = { muteRect: null, stopRect: null };

  function hasCapturingOverlay(state: Readonly<AppState>): boolean {
    return state.overlays.some((o) => !o.hidden && !o.nonCapturing);
  }

  return {
    id: "modern",
    name: "Kinetic Craft",

    render(ctx: SkinRenderContext) {
      const { frame, state, actions } = ctx;
      lastFrame = frame;

      // Full-screen obsidian canvas backdrop
      paint(frame, frame.rect, { fg: MODERN_PALETTE.ink, bg: MODERN_PALETTE.canvas });

      if (frame.rect.columns < 10 || frame.rect.rows < 6) {
        return;
      }

      const accent = accentController.update(frame, state);
      const morph = voice.updateMorph(frame, state.live.active);
      const composerLayout = composer.measureRows(frame, state, frame.rect.columns);

      // Smoothly interpolate bottom area height between composer and 5-row voice surface
      const rawBottomRows = Math.round(
        composerLayout.totalRows + (VOICE_SURFACE_ROWS - composerLayout.totalRows) * morph,
      );
      const maxBottom = Math.max(1, Math.min(8, frame.rect.rows - 5));
      const bottomRows = Math.max(1, Math.min(maxBottom, rawBottomRows));

      const [headerRect, bodyRect, ribbonRect, bottomRect, footerRect] = split(frame.rect, "rows", [
        1,
        -1,
        1,
        bottomRows,
        1,
      ]);

      // 1. Minimal 1-row top header bar
      if (headerRect) {
        headerHits = renderHeader(frame, headerRect, state, accent);
      }

      // 2. Main transcript + spring-sliding right inspector drawer
      if (bodyRect) {
        const drawerCols = drawer.widthFor(frame, state, bodyRect.columns);
        if (drawerCols > 0 && bodyRect.columns - drawerCols >= 16) {
          const [transcriptRect, drawerRect] = split(bodyRect, "columns", [-1, drawerCols]);
          if (transcriptRect) {
            transcript.render(frame, transcriptRect, state, accent);
          }
          if (drawerRect) {
            drawer.render(frame, drawerRect, state, accent);
          }
        } else {
          transcript.render(frame, bodyRect, state, accent);
        }
      }

      // 3. 1-row Bayer-dithered telemetry aurora ribbon (or 1px hairline at rest)
      if (ribbonRect) {
        ribbon.render(frame, ribbonRect, state, accent);
      }

      // 4. Composer OR dual-channel voice surface
      const modalCapturing =
        state.palette.open || state.dialog !== null || hasCapturingOverlay(state);
      voiceHits = { muteRect: null, stopRect: null };
      if (bottomRect) {
        if (state.live.active || morph > 0.5) {
          voiceHits = voice.render(frame, bottomRect, state);
        } else {
          composer.render(frame, bottomRect, state, actions, accent, !modalCapturing);
        }
      }

      // 5. Rolling telemetry odometer footer
      if (footerRect) {
        footer.render(frame, footerRect, state, accent);
      }

      // 6. Floating layers (autocomplete -> toasts -> extension overlays -> extension dialogs -> command palette)
      if (
        ribbonRect &&
        state.autocomplete.open &&
        !modalCapturing &&
        !state.live.active &&
        !state.customEditor
      ) {
        autocompletePopup.render(frame, state, ribbonRect.y, accent);
      }
      toasts.render(frame, state);
      modals.renderOverlays(frame, state.overlays, accent);
      if (state.dialog) {
        modals.renderDialog(frame, state.dialog, accent);
      }
      palette.render(frame, state, accent);
    },

    handleKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean {
      // 1. Gliding Command Palette
      if (state.palette.open) {
        return palette.handleKey(key, state, actions);
      }

      // 2. Bridged Extension Dialog
      if (state.dialog) {
        return modals.handleDialogKey(key, state.dialog, actions);
      }

      // 3. Bridged Extension Capturing Overlay
      if (hasCapturingOverlay(state)) {
        return modals.handleOverlayKey(key, state.overlays, actions);
      }

      // 4. Mouse interaction (clicks & wheel)
      if (key.name === "mouse" && key.mouse) {
        const m = key.mouse;
        if (m.action === "scroll-up") {
          return transcript.scrollBy(-3);
        }
        if (m.action === "scroll-down") {
          return transcript.scrollBy(3);
        }
        if (m.action === "press" && m.button === "left") {
          if (autocompletePopup.handleClick(m.x, m.y, actions)) {
            return true;
          }
          if (toasts.handleClick(m.x, m.y, actions)) {
            return true;
          }
          if (rectContains(headerHits.skinChipRect, m.x, m.y)) {
            actions.switchSkin("win95");
            return true;
          }
          if (rectContains(headerHits.drawerChipRect, m.x, m.y)) {
            actions.toggleDrawer();
            return true;
          }
          if (rectContains(voiceHits.muteRect, m.x, m.y)) {
            actions.toggleLiveMute?.();
            return true;
          }
          if (rectContains(voiceHits.stopRect, m.x, m.y)) {
            actions.stopLive?.();
            return true;
          }
          if (drawer.handleClick(m.x, m.y, actions)) {
            return true;
          }
          if (lastFrame && transcript.handleClick(m.x, m.y, lastFrame, actions)) {
            return true;
          }
        }
        return false;
      }

      // 5. Voice mode hotkeys
      if (state.live.active) {
        if (key.name === "char" && key.base === "space" && !key.ctrl && !key.alt) {
          actions.toggleLiveMute?.();
          return true;
        }
        if (key.name === "escape") {
          actions.stopLive?.();
          return true;
        }
      }

      // 6. Global Modern skin shortcuts (Ctrl+K & Ctrl+B defer to readline when composer has text)
      if (
        matchesShortcut(key, "alt+k") ||
        (matchesShortcut(key, "ctrl+k") && state.editorText.length === 0)
      ) {
        actions.openPalette();
        return true;
      }
      if (matchesShortcut(key, "ctrl+o")) {
        actions.toggleToolsExpanded();
        return true;
      }
      if (
        matchesShortcut(key, "alt+i") ||
        (matchesShortcut(key, "ctrl+b") && state.editorText.length === 0)
      ) {
        actions.toggleDrawer();
        return true;
      }
      if (key.name === "escape") {
        if (
          state.phase === "streaming" ||
          state.phase === "thinking" ||
          state.phase === "tool" ||
          state.phase === "retrying"
        ) {
          actions.abort();
          return true;
        }
        if (state.drawer.open) {
          actions.toggleDrawer();
          return true;
        }
        return false;
      }

      // 7. Transcript scrolling
      if (key.name === "pageup") {
        return transcript.scrollPage(-1);
      }
      if (key.name === "pagedown") {
        return transcript.scrollPage(1);
      }
      if (key.name === "up" && key.shift) {
        return transcript.scrollBy(-1);
      }
      if (key.name === "down" && key.shift) {
        return transcript.scrollBy(1);
      }
      if (key.name === "home" && state.editorText.length === 0) {
        return transcript.scrollToTop();
      }
      if (key.name === "end" && state.editorText.length === 0) {
        return transcript.scrollToBottom();
      }

      // 8. Custom extension editor forwarding
      if (state.customEditor) {
        const raw = tuiKeyToRawInput(key);
        if (raw !== null) {
          actions.forwardInputToPi(raw);
          return true;
        }
      }

      // 9. Native Modern composer editing
      if (!state.live.active) {
        return composer.handleKey(key, state, actions);
      }

      return false;
    },

    onActivate(state) {
      accentController.reset();
      if (state.drawer.open) {
        // Keep drawer state synchronized
      }
    },

    onDeactivate() {
      palette.reset();
    },

    dispose() {
      accentController.reset();
      ribbon.reset();
      voice.reset();
      transcript.reset();
      drawer.reset();
      footer.reset();
      composer.reset();
      autocompletePopup.reset();
      palette.reset();
      toasts.reset();
      lastFrame = null;
    },
  };
}

export { createAuroraRibbon } from "./ribbon.ts";
export {
  createModernTuiTheme,
  createPhaseAccentController,
  MODERN_PALETTE,
  PHASE_ACCENTS,
} from "./theme.ts";
export { createTranscriptView } from "./transcript.ts";
export { createVoiceSurface, VOICE_SURFACE_ROWS } from "./voice.ts";
