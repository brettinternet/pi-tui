# pi-tui

An animated 60fps terminal UI for [Pi](https://github.com/earendil-works/pi) powered by Vercel Labs' [`tui`](https://github.com/vercel-labs/tui) engine — with full Pi extension, tool, shortcut, MCP, skill, and `pi-live` voice support.

## Skins

- **Modern ("Kinetic Craft")** (`--skin modern`): Spring-driven layout & tool accordions, per-token streaming bloom, 1-row Bayer-dithered aurora telemetry ribbon, gliding command palette, rolling telemetry odometers, spring-sliding inspector drawer, and dual-channel `pi-live` voice waveform.
- **Retro ("Pi 95")** (`--skin win95`): Draggable pixel-beveled Windows 95/98 desktop micro-OS with Win98 titlebar gradients, Taskbar + Start Menu, animated Clippy wired to Pi + `pi-live`, `Voice.exe` oscilloscope, `TaskMgr.exe`, Flying Files, and Disk Defragmenter compaction.

Live skin switches animate with a CRT collapse + phosphor dot flash into **Pi 95** and a Bayer-dithered diagonal aurora dissolve into **Modern** — with zero-CPU idle rendering when animations settle.

## Install with mise

```sh
mise use -g github:brettinternet/pi-tui
pi-tui
```

## Task Targets

```sh
task init             # Install pinned tools, dependencies, and Git hooks
task run              # Run pi-tui against your Pi config & extensions
task run:modern       # Launch pi-tui with the Modern Kinetic Craft skin
task run:win95        # Launch pi-tui with the Retro Pi 95 + Clippy skin
task demo:modern      # Interactive Modern showcase (no API key needed)
task demo:win95       # Interactive Pi 95 + Clippy showcase (no API key needed)
task ci               # Full security, lint, typecheck, test, and smoke gate
```

## Keyboard Shortcuts

| Shortcut              | Action                                                       |
| --------------------- | ------------------------------------------------------------ |
| `Alt+S`               | Hot-swap skin (`modern` ↔ `win95`) with live transition      |
| `Ctrl+P` / `Ctrl+K`   | Open / close Command Palette                                 |
| `Ctrl+L`              | Toggle `pi-live` voice mode (simulated duplex in `--demo`)   |
| `Ctrl+O`              | Expand / collapse all tool call accordions                   |
| `Alt+I` / `Ctrl+B`    | Toggle Inspector Drawer (Modern)                             |
| `Alt+Tab`             | Cycle desktop windows (Pi 95)                                |
| `F10`                 | Toggle Start Menu (Pi 95)                                    |
| `Space`               | Toggle microphone mute while `pi-live` is active             |
| `PageUp` / `PageDown` | Scroll transcript                                            |
| `Escape`              | Close palette/overlay, stop live voice, or abort active turn |
| `Ctrl+C` / `Ctrl+D`   | Abort turn, clear input, or quit                             |

## Slash Commands

| Command                                   | Description                                               |
| ----------------------------------------- | --------------------------------------------------------- |
| `/skin [modern\|win95]`                   | Switch UI skin live with CRT / liquid dissolve transition |
| `/live`                                   | Start or stop `pi-live` voice conversation                |
| `/clippy`                                 | Show or hide Clippy (Pi 95)                               |
| `/drawer [session\|tools\|context\|diff]` | Toggle the Modern inspector drawer                        |
| `/palette`                                | Open the command palette                                  |
| `/model [search]`                         | Open Pi model selector                                    |
| `/thinking`                               | Select thinking level                                     |
| `/resume`                                 | Resume a previous Pi session                              |
| `/tree`                                   | Navigate the session tree                                 |
| `/compact [instructions]`                 | Compact context (odometer drop / Win95 Disk Defragmenter) |
| `/settings`                               | Open Pi settings selector                                 |
| `/new`                                    | Start a new session                                       |
| `/fork`                                   | Fork from an earlier user message                         |
| `/help`                                   | Show commands and keyboard shortcuts                      |
| `/quit`                                   | Exit `pi-tui`                                             |
| `!cmd` / `!!cmd`                          | Run a shell command via Pi                                |

In `--demo` mode, additional showcase commands are available: `/confirm` (confirmation dialog + Clippy), `/error` (error shake + retry toast), and `/demo tour` (replay the full choreography).
