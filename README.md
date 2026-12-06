# pitui

[![CI](https://github.com/brettinternet/pitui/actions/workflows/ci.yaml/badge.svg)](https://github.com/brettinternet/pitui/actions/workflows/ci.yaml)

Animated terminal UI for [Pi](https://github.com/earendil-works/pi) built with [`tui`](https://github.com/vercel-labs/tui). Full Pi CLI, extension, tool, MCP, skill, and [`pi-live-codex`](https://www.npmjs.com/package/pi-live-codex) voice support with zero-CPU idle rendering.

### Modern (`--skin modern`)

![Modern Kinetic Craft theme demo](docs/demo-modern.gif)

### Pi 95 (`--skin win95`)

![Retro Pi 95 theme demo](docs/demo-win95.gif)

## Install & Run

Install via [`mise`](https://mise.jdx.dev) or download a standalone binary (`darwin`/`linux`, `arm64`/`amd64`) from [GitHub Releases](https://github.com/brettinternet/pitui/releases) — Pi is bundled and shares your `~/.pi` config, sessions, and extensions (`pitui auth` to sign in).

```sh
mise use -g github:brettinternet/pitui
pitui install npm:pi-live-codex               # Optional: live voice (github.com/brettinternet/pi-extensions)

pitui                                         # Modern skin (default)
pitui --skin win95 --model anthropic/opus-5.5 # Pi 95 skin + forwarded Pi flags
pitui --demo                                  # Interactive offline showcase
```

All standard Pi flags, subcommands (`auth`, `list`, `install`, …), slash commands, and extensions work unchanged; see `pitui --help`. Live voice requires [`pi-live-codex`](https://www.npmjs.com/package/pi-live-codex) from [brettinternet/pi-extensions](https://github.com/brettinternet/pi-extensions) (`--demo` simulates it offline). Best in a 24-bit truecolor terminal.

## Controls

Full mouse support works alongside the keyboard: click tool cards, code `Copy` pills, and drawer tabs in Modern, or drag/minimize/maximize windows, browse CWD via Explorer, click desktop icons or Clippy, and open `[⊞ Start]` in Pi 95.

| Key / Command                 | Action                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| `Alt+S` / `/skin`             | Hot-swap `modern` ↔ `win95`                                                                   |
| `Alt+K` / `Ctrl+K` (empty)    | Command palette                                                                               |
| `/` + `Tab` / `Enter`         | Slash-command & argument autocomplete (Pi, extensions, templates, skills, `@file`)            |
| `Ctrl+L` / `/live`            | Toggle [`pi-live-codex`](https://www.npmjs.com/package/pi-live-codex) voice (`Space` to mute) |
| `Ctrl+O`                      | Expand / collapse tool accordions                                                             |
| `Alt+I` / `Ctrl+B` (empty)    | Inspector drawer (Modern)                                                                     |
| `Alt+Tab` / `F10` / `/clippy` | Cycle windows / Start menu / Clippy (Pi 95)                                                   |
| `Esc` / `Ctrl+C`              | Close overlay, stop voice, abort turn, or quit                                                |

Standard readline prompt editing (`Alt+B`/`F`/`Backspace`/`D`, `Ctrl+A`/`E`/`F`/`B`/`U`/`K`/`W`/`Y`/`T`/`-`, `Up`/`Down`/`Ctrl+P`/`N` history) and `~/.pi/agent/keybindings.json` bindings are honored in both skins.

## Development

```sh
task init        # Install pinned tools, dependencies, and Git hooks
task demo:modern # Run interactive Modern showcase
task demo:win95  # Run interactive Pi 95 showcase
task docs:demo   # Re-record docs/demo-modern.gif & docs/demo-win95.gif from VHS tapes
task ci          # Security, lint, typecheck, format, tests, and smoke checks
```

Demo recordings are reproducible via [`docs/demo-modern.tape`](docs/demo-modern.tape) and [`docs/demo-win95.tape`](docs/demo-win95.tape).
