---
id: PT-5
title: Skin registry, live transition effects, interactive --demo showcase, and integration polish
status: done
type: feature
priority: high
labels: [integration]
blocked_by: [PT-2, PT-3, PT-4]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:49:35Z
---

Wire both skins, signature live transitions, and a rich zero-API-key interactive demo mode into pi-tui, and polish all shared UX/shortcut/bridge edge cases:

- src/skins/registry.ts & src/skins/transitions.ts: Pluggable skin registry supporting live /skin modern, /skin win95, and Alt+S / Ctrl+T hot-swapping with signature animated transitions: CRT horizontal collapse + green phosphor dot into/out of Win95, and sleek Bayer-dithered liquid dissolve into Modern.
- src/runtime/demo-driver.ts: Rich interactive --demo mode (no API keys needed!) that simulates a realistic Pi coding session on demand and via interactive prompts: streaming markdown with code blocks, parallel tool executions (read/grep/edit/bash with diff + Flying Files), compaction (rolling odometer in Modern / Disk Defragmenter in Win95), simulated pi-live dual-channel voice conversation with real sine/speech-envelope inputLevel & outputLevel waveforms + captions + Clippy lip-sync, confirmation dialog, and live skin hot-swap.
- Full wiring in src/cli.ts and src/runtime/session-bridge.ts, README polish with keybindings/commands/mise install instructions, and end-to-end createTestApp integration tests covering live skin transitions, shortcut dispatch, mouse interactions, and bridged extension components.

## Acceptance criteria

- [x] Live /skin switching and Alt+S trigger CRT collapse / liquid dissolve transition animations cleanly between Modern and Pi 95
  Evidence: Implemented SkinTransitionController in src/skins/transitions.ts (420ms CRT horizontal collapse + phosphor dot flash into win95, 380ms Bayer-dithered diagonal aurora liquid dissolve via drawShader into modern) wired through SkinManager in src/skins/registry.ts and session-bridge.ts; verified in test/integration.test.ts
- [x] task demo:modern and task demo:win95 showcase streaming markdown, tool accordions, diffs, compaction, simulated pi-live audio + Clippy, and interactive prompts without API credentials
  Evidence: Implemented zero-API-key interactive demo driver in src/runtime/demo-driver.ts with initial choreography (streaming markdown + TypeScript code block, parallel read/grep/edit tools with diff + >1.5s Flying Files trigger), interactive prompt streaming, /live & Ctrl+L duplex waveforms + captions + Clippy + Voice.exe, /compact odometer drop & Disk Defragmenter, /confirm Clippy dialog, /error shake + retry, and /demo tour; verified in test/integration.test.ts
- [x] End-to-end createTestApp integration tests cover skin transitions, command dispatch, mouse interaction, and bridged pi-tui components; task ci passes
  Evidence: Added E2E createTestApp integration suite in test/integration.test.ts covering CRT/liquid skin transitions, demo driver features, Ctrl+O/Ctrl+P/Ctrl+L/Alt+S/Escape shortcuts, mouse click/drag, and bridged pi-tui overlays across both skins; task ci passed (54/54 tests, 0 lint/type/format/security errors)
