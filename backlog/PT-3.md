---
id: PT-3
title: Modern Kinetic Craft animated skin
status: done
type: feature
priority: high
labels: [skin-modern]
blocked_by: [PT-1]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:32:54Z
---

Build the Modern 'Kinetic Craft' skin under src/skins/modern/ (Linear x Raycast x Teenage Engineering aesthetic: quiet luxury, spring physics, fluid clarity, 0% CPU at rest):

- src/skins/modern/theme.ts: Cohesive dark truecolor palette, semantic style builders, stepped color interpolation helpers, and state-driven accent hues (idle graphite, streaming electric blue, thinking violet, voice emerald, blocked amber, error coral).
- src/skins/modern/ribbon.ts: 1-row Bayer-dithered telemetry aurora shader (drawShader) above the composer: slow deep-violet breathing during thinking, electric-blue velocity-coupled shimmer during streaming, multi-node pulse for parallel tools, and smooth dissolve back to a crisp 1px hairline at rest (0% CPU).
- src/skins/modern/voice.ts: Dual-channel pi-live voice surface that spring-morphs the composer into a 5-row braille multi-harmonic wave + subtle pointer-reactive aurora shader driven by inputLevel (cool cyan from left) and outputLevel (warm amber/violet from right), with blooming live captions and smooth mute damping.
- src/skins/modern/transcript.ts: Kinetic markdown transcript with per-token 16-step color bloom on arriving lines, luminous breathing cursor, spring-accordion tool cards (Ctrl+O or click to expand/collapse with traveling border highlight while running, emerald/coral settle pulse, inline edit diff micro-bar via drawMeter, clickable Copy pill on code blocks), and ScrollArea mouse/keyboard scrolling.
- src/skins/modern/chrome.ts & src/skins/modern/index.ts: Minimal top header pill, spring-sliding right inspector drawer (session/tools/context/diff), gliding command palette (spring highlight bar inspired by glide.ts), rolling odometer footer (createTransition for tokens/context %/cost + drawSparkline), spring slide-in toasts with shrinking hairline timer, clean welcome canvas that fades on first prompt, and bridged extension overlays/widgets/dialogs rendered inside elevated modern cards.

## Acceptance criteria

- [x] Modern skin renders welcome state, streaming markdown with token bloom, spring-accordion tool cards, 1-row Bayer-dithered shader ribbon, rolling telemetry footer, and spring slide-in toasts
  Evidence: Implemented welcome canvas, streaming markdown with 16-step token bloom, breathing cursor, spring-accordion tool cards, 1-row Bayer-dithered aurora ribbon, rolling odometer footer, and spring slide-in toasts in src/skins/modern/
- [x] Modern skin supports spring-sliding inspector drawer, gliding command palette, mouse hover/click/wheel interaction, and bridged pi-tui overlays/dialogs
  Evidence: Implemented spring-sliding inspector drawer (Session/Tools/Context/Diff), gliding command palette with drawMatches, mouse click/hover/wheel handling, and bridged pi-tui overlays/dialogs/widgets in src/skins/modern/chrome.ts & index.ts
- [x] Modern skin morphs composer into dual-channel braille/shader voice wave when pi-live is active and drops to 0% CPU (no frame.animate) when idle
  Evidence: Implemented dual-channel braille+shader voice surface in src/skins/modern/voice.ts with spring composer morph, mute damping, live captions, and verified frame.animating === false at idle rest
- [x] createTestApp frame-stepping tests verify spring animations, ribbon states, voice mode, and layout across narrow and wide terminals; task ci passes
  Evidence: Added 9 createTestApp frame-stepping tests in test/skin-modern.test.ts covering welcome/rest, bloom/Copy, tool accordions, ribbon phases, voice mode, drawer, palette, toasts/overlays/dialogs, and 80x24 + 140x42 layouts; task ci passed (28/28 tests)
