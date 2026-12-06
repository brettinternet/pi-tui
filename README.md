# pi-tui

An animated 60fps terminal UI for [Pi](https://github.com/earendil-works/pi) powered by Vercel Labs' [`tui`](https://github.com/vercel-labs/tui) engine — with full Pi extension, tool, shortcut, and `pi-live` voice support.

## Skins

- **Modern ("Kinetic Craft")** (`--skin modern`): Spring-driven layout & tool accordions, per-token streaming fade-in, 1-row Bayer-dithered aurora telemetry ribbon, gliding command palette, rolling footer odometers, and dual-channel `pi-live` voice wave.
- **Retro ("Pi 95")** (`--skin win95`): Tactile Windows 95/98 desktop micro-OS with draggable pixel-beveled windows, Taskbar + Start Menu, animated Clippy wired to Pi + `pi-live`, `Voice.exe` oscilloscope, `TaskMgr.exe`, and Disk Defragmenter compaction.

Switch skins live at any time with `/skin modern`, `/skin win95`, or `Alt+S`.

## Install with mise

```sh
mise use -g github:brettinternet/pi-tui
pi-tui
```

## Local Development

```sh
task init
task run              # Run pi-tui against your Pi config & extensions
task demo:modern      # Interactive Modern showcase (no API key needed)
task demo:win95       # Interactive Pi 95 + Clippy showcase (no API key needed)
task ci               # Full security, lint, typecheck, test, and smoke gate
```
