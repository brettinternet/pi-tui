---
id: PT-1
title: Core state store, motion engine, skin contracts, and pi-tui compatibility bridge
status: done
type: feature
priority: high
labels: [foundation]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:19:30Z
---

Implement the foundational architecture under src/state/ and src/bridge/ so the Pi SDK runtime and both animated skins (Modern and Pi 95) share a clean, well-typed contract:

- src/state/types.ts: Complete shared view-model types (AppState, TranscriptItem, ToolCallState, LiveVoiceState, ToastItem, DrawerState, ModalState, PaletteState, SessionMetrics, SkinId, Skin, SkinActions, SkinRenderContext, ExtensionOverlayEntry, ExtensionWidgetEntry).
- src/state/store.ts: Reactive state store supporting transcript streaming (with per-chunk arrival timestamps for token fade bloom and rolling tokens/sec velocity), tool execution lifecycle, thinking blocks, compaction progress, retry/error state, queue state, toasts with TTL, drawers, extension widgets/overlays/statuses/custom editor, and live-voice telemetry.
- src/state/motion.ts: Motion primitives built on Vercel tui's createSpring, createTransition, and easings (odometer counters, spring accordions, smooth slide drawers, stepped hex color mixer for low-style-count fades, damped peak-hold meter).
- src/bridge/ansi-blit.ts: High-fidelity ANSI SGR (16/256/truecolor fg/bg, bold/dim/italic/underline/inverse/strikethrough), OSC 8 hyperlinks, Unicode wide/combining grapheme, CURSOR_MARKER, and FAKE_CURSOR parser that blits pi-tui Component.render(width) lines into tui Frame cells clipped to a Rect.
- src/bridge/shim-tui.ts: Lightweight pi-tui TUI shim forwarding requestRender() to tui app.redraw(), exposing terminal dimensions, overlay stack, focus tracking, and invalidation.
- src/bridge/input-adapter.ts: Bidirectional conversion between Vercel tui Key/Mouse events and pi-tui raw VT escape sequences + TuiMouseEvent (including bracketed paste, arrows, modifiers, Kitty/legacy keys, wheel, clicks, drags).
- src/bridge/live-parser.ts: Telemetry bridge for pi-live (live-codex): subscribes to pi.events (live-codex:state / live-codex:levels if emitted) AND extracts phase, spectrum energy, transcripts, attachments, and work status from LiveVisualizer render frames so pi-live integrates seamlessly with zero changes required to pi-extensions.

## Acceptance criteria

- [x] src/state/types.ts, src/state/store.ts, and src/state/motion.ts compile cleanly and export settled contracts for runtime and skins
  Evidence: Implemented src/state/types.ts, src/state/store.ts, and src/state/motion.ts; tsc --noEmit and biome check pass cleanly
- [x] src/bridge/ansi-blit.ts accurately renders SGR truecolor/256/16 colors, text attributes, OSC 8 links, wide characters, and maps CURSOR_MARKER to frame.cursor
  Evidence: Implemented src/bridge/ansi-blit.ts with SGR 16/256/truecolor, attributes, OSC 8 links, wide chars, CURSOR_MARKER, and FAKE_CURSOR; verified in test/ansi-blit.test.ts
- [x] src/bridge/shim-tui.ts, src/bridge/input-adapter.ts, and src/bridge/live-parser.ts bridge pi-tui components, keyboard/mouse input, and live-codex telemetry
  Evidence: Implemented src/bridge/shim-tui.ts, src/bridge/input-adapter.ts, and src/bridge/live-parser.ts; verified with pi-tui matchesKey and EventBus tests
- [x] Unit tests cover ANSI blitting, key/mouse translation, store state transitions, and live-visualizer frame extraction; task ci passes
  Evidence: Added unit tests in test/ansi-blit.test.ts, test/input-adapter.test.ts, test/store.test.ts, and test/live-parser.test.ts; task ci passes (19/19 tests)
