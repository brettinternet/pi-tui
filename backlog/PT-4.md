---
id: PT-4
title: Retro Pi 95 Windows desktop, animated Clippy, Voice.exe, and TaskMgr.exe skin
status: done
type: feature
priority: high
labels: [skin-win95]
blocked_by: [PT-1]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:40:53Z
---

Build the Retro 'Pi 95' skin under src/skins/win95/ and src/assets/ — a tactile, joyful Windows 95/98 desktop micro-OS in the terminal with animated Clippy tightly integrated with Pi and pi-live:

- src/assets/clippy-sprites.ts: Expressive multi-frame half-block pixel-art Clippy sprites (with half-cell vertical sub-pixel shift frames) covering entrance/uncoil, idle blink, mouse-tracking eyes, chin-tap thinking + lightbulb pop, magnifying glass (read/grep/find), notepad scribble (edit/write), hard hat + sparks (bash), cupped ear (pi-live listening), mouth/wire-sync speaking (pi-live outputLevel), helpful confirm pose, and panicked error pose.
- src/skins/win95/clippy.ts: Spring-positioned floating Clippy desktop assistant with classic pale-yellow (#ffffe1) tail-pointed speech bubble, mouse pointer eye-tracking, state machine tied to Pi agent/tool/error events and pi-live voice state, plus clickable Win95 [Approve] / [Deny] buttons on confirmation prompts.
- src/skins/win95/window-manager.ts & src/skins/win95/chrome.ts: #008080 teal desktop with clickable left icons (My Repo, Sessions, Voice.exe, TaskMgr.exe, Recycle Bin), optional idle braille Starfield/Mystify screensaver, pixel-beveled 3D draggable windows with Bayer-dithered Win98 titlebar gradients (#000080 -> #1084d0), soft alpha drop shadows, clickable [_] [□] [×] buttons, z-ordering, classic wireframe zoom minimize/restore animation, pinned Taskbar, cascading Start Menu wired to Pi commands + /skin modern + /live + /clippy, and system tray with mic LED and live clock.
- src/skins/win95/apps.ts & src/skins/win95/index.ts: Main 'PI.EXE' chat + composer window (wrapping bridged Pi extension dialogs/widgets in Win95 chrome), draggable 'Voice.exe' Winamp/Sound Recorder mini-window (green-on-black braille oscilloscope, segmented green->yellow->red VU meter with peak-hold gravity, [REC] [MUTE] [STOP] transport buttons, transcript tape), draggable 'TaskMgr.exe' window (running tools, subagents, CPU-style braille token/context graph), Flying Files progress dialog on long tools, Disk Defragmenter block-map animation during compaction, and spring-damped shake + mini-BSOD flash on errors.

## Acceptance criteria

- [x] Pi 95 renders teal desktop, pixel-beveled draggable windows with Win98 gradient titlebars, soft drop shadows, wireframe minimize/restore animation, Taskbar, and cascading Start Menu
  Evidence: Implemented teal #008080 desktop, desktop icons, Starfield screensaver, 3D beveled draggable windows with Bayer-dithered Win98 titlebar gradients, drop shadows, 180ms wireframe minimize/restore zoom, Taskbar, and cascading Start Menu in src/skins/win95/chrome.ts and window-manager.ts.
- [x] Animated Clippy renders with half-block pixel art, pale-yellow speech bubbles, eye-tracking, and distinct animations for idle, thinking, tools, errors, confirmations, and pi-live listening/speaking
  Evidence: Implemented half-block pixel-art Clippy sprites (10 animated poses + eye tracking + half-cell bobbing) in src/assets/clippy-sprites.ts and spring-positioned Clippy assistant with pale-yellow #ffffe1 tail-pointed speech bubbles and clickable Approve/Deny buttons in src/skins/win95/clippy.ts.
- [x] Voice.exe oscilloscope/VU meter, TaskMgr.exe performance graph, Flying Files overlay, and Disk Defragmenter compaction view work interactively
  Evidence: Implemented PI.EXE, Voice.exe (braille oscilloscope, peak-hold VU meters, transport buttons, transcript tape), TaskMgr.exe (braille velocity graph, context bar, active tools), Flying Files overlay, Disk Defragmenter block grid, and Mini-BSOD/shake in src/skins/win95/apps.ts and index.ts.
- [x] createTestApp frame-stepping tests verify window dragging/z-order, Start Menu, Clippy state transitions, and Voice.exe rendering; task ci passes
  Evidence: Added createTestApp frame-stepping suite in test/skin-win95.test.ts covering desktop/Taskbar/Start Menu, dragging/z-order, wireframe minimize/restore, Clippy transitions, Voice.exe, TaskMgr.exe, Flying Files, Disk Defragmenter, and bridged overlays; task ci passed 28/28 tests.
