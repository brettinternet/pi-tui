# Agents

## Project Overview

`pitui` is a standalone animated terminal UI wrapping `@earendil-works/pi-coding-agent` via Vercel Labs' `tui` engine.
It preserves full Pi functionality (extensions, tools, shortcuts, skills, MCP, `pi-live`) via an in-process SDK session and a `@earendil-works/pi-tui` compatibility bridge, while rendering two swappable 60fps skins:

1. **Modern ("Kinetic Craft")**: Spring physics, per-token streaming bloom, 1-row Bayer-dithered aurora shader ribbon, gliding command palette, rolling telemetry odometers, and dual-channel voice waveform.
2. **Retro ("Pi 95")**: Draggable pixel-beveled Windows 95/98 desktop, Win98 titlebar gradients, Taskbar + Start Menu, animated Clippy integrated with Pi + `pi-live`, `Voice.exe` oscilloscope, `TaskMgr.exe`, Flying Files, and Disk Defragmenter compaction.

## Tooling & Fast Feedback

- Install pinned tools, dependencies, and hooks with `task init`.
- Run managed tools via `task` targets or `mise exec <tool> -- <cmd>`.
- Use the smallest verification loop that covers your change:

| Change                              | Run                 |
| ----------------------------------- | ------------------- |
| Before every commit (staged files)  | `task check:staged` |
| TypeScript or JSON changes          | `task check:lint`   |
| Type checking                       | `task check:type`   |
| YAML or Markdown docs               | `task check:format` |
| Unit / frame-stepping TUI tests     | `task test`         |
| Cross-cutting changes or final gate | `task ci`           |

- Format with `task fix`. Never run Prettier from a subdirectory.
- Use Conventional Commits (`type(scope): summary`); enforced by the `commit-msg` hook. Never add `Co-Authored-By` trailers.

## Git, Worktrees & Backlog

- Track implementation tasks in the repository's `bl` Markdown backlog (`bl ls --json`, `bl show ID --json`, `bl ac ID check N --evidence ... --if-version V`).
- Agent work runs in Worktrunk worktrees under `.worktrees/`: `mise exec worktrunk -- wt switch --create <branch> --base main --no-cd --format=json`.
- Run `task ci` before committing and merging to `main`.
- Do not edit files outside the current task scope.
