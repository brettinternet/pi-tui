---
id: PT-7
title: Rename pi-tui to pitui, forward all Pi CLI args/subcommands, and release v0.2.0
status: todo
type: feature
priority: high
labels: [cli]
created: 2026-12-06T15:00:05Z
updated: 2026-12-06T15:00:05Z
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

- [ ] All project references, binary name, release archive names (pitui_<target>.tar.gz), workflows, Taskfile, and docs use pitui with zero stale pi-tui product references (while keeping @earendil-works/pi-tui imports intact)
- [ ] Interactive pitui forwards all Pi CLI flags (including --model anthropic/opus-5.5, --provider, --thinking, --models, --tools, -e/--extension, --session, --fork, @file, and unknown extension flags) and delegates Pi subcommands (install, remove, uninstall, update, list, config, auth, mcp) and non-interactive modes (-p, --mode, --export, --list-models) to Pi main()
- [ ] Unit tests verify flag extraction, --model anthropic/opus-5.5 and extension flag forwarding, subcommand delegation, and release packaging for pitui; task ci passes
- [ ] GitHub CI passes on main and v0.2.0 release publishes pitui_darwin_arm64.tar.gz, pitui_darwin_amd64.tar.gz, pitui_linux_amd64.tar.gz, pitui_linux_arm64.tar.gz, and checksums.txt on brettinternet/pitui
