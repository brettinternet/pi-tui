# pitui

[![CI](https://github.com/brettinternet/pitui/actions/workflows/ci.yaml/badge.svg)](https://github.com/brettinternet/pitui/actions/workflows/ci.yaml)

Animated terminal UI for [Pi](https://github.com/earendil-works/pi) built with [`tui`](https://github.com/vercel-labs/tui). Full Pi CLI, extension, tool, MCP, skill, and [`pi-live-codex`](https://www.npmjs.com/package/pi-live-codex) voice support with zero-CPU idle rendering.

### Modern (`--skin modern`)

![Modern Kinetic Craft theme demo](docs/demo-modern.gif)

### Pi 95 (`--skin win95`)

![Retro Pi 95 theme demo](docs/demo-win95.gif)

## Install & Run

```sh
mise use -g github:brettinternet/pitui
pitui install npm:pi-live-codex               # Optional: live voice (github.com/brettinternet/pi-extensions)

pitui                                         # Modern skin (default)
pitui --skin win95 --model anthropic/opus-5.5 # Pi 95 skin + forwarded Pi flags
pitui --demo                                  # Interactive offline showcase
```

Every standard Pi flag, subcommand (`auth`, `list`, `install`, …), slash command, and extension works unchanged. Switch skins live anytime with `Alt+S` or `/skin`. Live voice requires [`pi-live-codex`](https://www.npmjs.com/package/pi-live-codex) from [brettinternet/pi-extensions](https://github.com/brettinternet/pi-extensions) (`--demo` simulates it offline).

## Controls

| Key / Command                 | Action                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| `Alt+S` / `/skin`             | Hot-swap `modern` ↔ `win95`                                                                   |
| `Ctrl+K` / `Ctrl+P`           | Command palette                                                                               |
| `Ctrl+L` / `/live`            | Toggle [`pi-live-codex`](https://www.npmjs.com/package/pi-live-codex) voice (`Space` to mute) |
| `Ctrl+O`                      | Expand / collapse tool accordions                                                             |
| `Ctrl+B` / `Alt+I`            | Inspector drawer (Modern)                                                                     |
| `Alt+Tab` / `F10` / `/clippy` | Cycle windows / Start menu / Clippy (Pi 95)                                                   |
| `Esc` / `Ctrl+C`              | Close overlay, stop voice, abort turn, or quit                                                |

## Development

```sh
task init        # Install pinned tools, dependencies, and Git hooks
task demo:modern # Run interactive Modern showcase
task demo:win95  # Run interactive Pi 95 showcase
task docs:demo   # Re-record docs/demo-modern.gif & docs/demo-win95.gif from VHS tapes
task ci          # Security, lint, typecheck, format, tests, and smoke checks
```

Demo recordings are reproducible via [`docs/demo-modern.tape`](docs/demo-modern.tape) and [`docs/demo-win95.tape`](docs/demo-win95.tape).
