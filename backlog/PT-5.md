---
id: PT-5
title: Skin registry, live transition effects, interactive --demo showcase, and integration polish
status: todo
type: feature
priority: high
labels: [integration]
blocked_by: [PT-2, PT-3, PT-4]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:09:43Z
---

Wire both skins, signature live transitions, and a rich zero-API-key interactive demo mode into pi-tui, and polish all shared UX/shortcut/bridge edge cases:

- src/skins/registry.ts & src/skins/transitions.ts: Pluggable skin registry supporting live /skin modern, /skin win95, and Alt+S / Ctrl+T hot-swapping with signature animated transitions: CRT horizontal collapse + green phosphor dot into/out of Win95, and sleek Bayer-dithered liquid dissolve into Modern.
- src/runtime/demo-driver.ts: Rich interactive --demo mode (no API keys needed!) that simulates a realistic Pi coding session on demand and via interactive prompts: streaming markdown with code blocks, parallel tool executions (read/grep/edit/bash with diff + Flying Files), compaction (rolling odometer in Modern / Disk Defragmenter in Win95), simulated pi-live dual-channel voice conversation with real sine/speech-envelope inputLevel & outputLevel waveforms + captions + Clippy lip-sync, confirmation dialog, and live skin hot-swap.
- Full wiring in src/cli.ts and src/runtime/session-bridge.ts, README polish with keybindings/commands/mise install instructions, and end-to-end createTestApp integration tests covering live skin transitions, shortcut dispatch, mouse interactions, and bridged extension components.

## Acceptance criteria

- [ ] Live /skin switching and Alt+S trigger CRT collapse / liquid dissolve transition animations cleanly between Modern and Pi 95
- [ ] task demo:modern and task demo:win95 showcase streaming markdown, tool accordions, diffs, compaction, simulated pi-live audio + Clippy, and interactive prompts without API credentials
- [ ] End-to-end createTestApp integration tests cover skin transitions, command dispatch, mouse interaction, and bridged pi-tui components; task ci passes
