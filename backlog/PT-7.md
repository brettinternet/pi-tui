---
id: PT-7
title: Rename pi-tui to pitui, forward all Pi CLI args/subcommands, and release v0.2.0
status: done
type: feature
priority: high
labels: [cli]
created: 2026-12-06T15:00:05Z
updated: 2026-12-06T15:11:03Z
---

Rename the project, package, CLI binary, release archives, docs, and workflows from pi-tui to pitui (no hyphen), and wire full Pi CLI argument and subcommand forwarding without conflicting with Pi defaults:

1. Rename pi-tui -> pitui across package.json, src/version.ts, src/cli.ts, src/runtime/*, src/skins/*, scripts/release.ts, Taskfile.dist.yaml, cliff.toml, .github/workflows/release.yaml, AGENTS.md, README.md, and tests (keeping external package import '@earendil-works/pi-tui' intact!).
2. Full Pi CLI arg & subcommand forwarding in src/cli.ts and src/runtime/session-bridge.ts:
   - Pitui's own non-conflicting flags: --skin <modern|win95> (or --skin=...), --demo, --cwd <dir> (or --cwd=...).
   - Forward Pi subcommands directly to @earendil-works/pi-coding-agent's main(): install, remove, uninstall, update, list, config, auth, mcp.
   - Forward non-interactive/utility Pi invocations directly to main(): -p/--print, --mode (text|json|rpc), --export, --list-models, or non-TTY stdin/stdout (when not --demo).
   - In interactive mode, parse all remaining args through Pi's parseArgs() (normalizing --flag=value for Pi value flags so both '--model anthropic/opus-5.5' and '--model=anthropic/opus-5.5' work!), handle --agent-dir, and forward every Pi option into AgentSessionRuntime / createAgentSessionServices / createAgentSessionFromServices: --model (provider/id and :thinking), --provider, --api-key, --thinking, --models (scoped models), --system-prompt, --append-system-prompt, -c/--continue, -r/--resume, --session, --session-id, --fork, --session-dir, --no-session, --name/-n, --tools/-t, --exclude-tools/-xt, --no-tools/-nt, --no-builtin-tools/-nbt, -e/--extension, --no-extensions/-ne, --no-mcp, --skill, --no-skills/-ns, --prompt-template, --no-prompt-templates/-np, --theme, --use-theme, --no-themes, --no-context-files/-nc, --offline, --verbose, --approve/-a, --no-approve/-na, @file args, positional messages, and dynamic extension flags (unknownFlags -> extensionFlagValues).
   - Ensure pitui-specific interactive slash commands (/skin, /clippy, /drawer, /palette, /demo) do not conflict with Pi defaults and all Pi/extension slash commands forward cleanly.
3. Bump version to 0.2.0, verify standalone binary dist/pitui and extracted pitui_darwin_arm64.tar.gz, pass task ci, merge to main, push main + v0.2.0 tag, verify GitHub CI and Release workflows publish pitui_*.tar.gz and checksums.txt.

## Acceptance criteria

- [x] All project references, binary name, release archive names (pitui_<target>.tar.gz), workflows, Taskfile, and docs use pitui with zero stale pi-tui product references (while keeping @earendil-works/pi-tui imports intact)
  Evidence: Renamed all project references, package.json, src/version.ts, scripts/release.ts, .github/workflows/release.yaml, Taskfile.dist.yaml, cliff.toml, README.md, AGENTS.md, UI labels, and tests from pi-tui to pitui while keeping @earendil-works/pi-tui imports intact
- [x] Interactive pitui forwards all Pi CLI flags (including --model anthropic/opus-5.5, --provider, --thinking, --models, --tools, -e/--extension, --session, --fork, @file, and unknown extension flags) and delegates Pi subcommands (install, remove, uninstall, update, list, config, auth, mcp) and non-interactive modes (-p, --mode, --export, --list-models) to Pi main()
  Evidence: Updated src/cli.ts and src/runtime/session-bridge.ts to extract only --skin/--demo/--cwd, normalize Pi value flags, handle --agent-dir, forward all Pi CLI options and unknownFlags to AgentSessionRuntime, and delegate Pi subcommands and non-interactive modes to Pi main()
- [x] Unit tests verify flag extraction, --model anthropic/opus-5.5 and extension flag forwarding, subcommand delegation, and release packaging for pitui; task ci passes
  Evidence: Added CLI, forwarding, delegation, and release tests in test/cli.test.ts, test/smoke.test.ts, and test/release.test.ts; task ci passed (64 pass, 0 fail)
- [x] GitHub CI passes on main and v0.2.0 release publishes pitui_darwin_arm64.tar.gz, pitui_darwin_amd64.tar.gz, pitui_linux_amd64.tar.gz, pitui_linux_arm64.tar.gz, and checksums.txt on brettinternet/pitui
  Evidence: GitHub CI run 47665067394 passed on main and Release run 47665150045 published v0.2.0 with pitui_darwin_arm64.tar.gz, pitui_darwin_amd64.tar.gz, pitui_linux_amd64.tar.gz, pitui_linux_arm64.tar.gz, and checksums.txt
