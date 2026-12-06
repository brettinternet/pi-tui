---
id: PT-8
title: Add VHS CLI theme demos and concise show-don't-tell README
status: done
type: docs
priority: medium
labels: [docs]
created: 2026-12-06T15:17:32Z
updated: 2026-12-06T15:25:56Z
---

Add reproducible VHS tape scripts (docs/demo-modern.tape, docs/demo-win95.tape), generate docs/demo-modern.gif and docs/demo-win95.gif via task docs:demo, visually inspect the rendered animations, and tighten README.md to be concise and visual (show rather than tell).

## Acceptance criteria

- [ ] docs/demo-modern.tape and docs/demo-win95.tape render crisp, visually verified GIFs showcasing Modern Kinetic Craft, Retro Pi 95 + Clippy + Voice.exe + Defrag, and live skin transitions
- [ ] Taskfile.dist.yaml provides task docs:demo to regenerate the GIFs reproducibly
- [ ] README.md embeds both demos prominently, stays concise and scannable, and passes task ci
