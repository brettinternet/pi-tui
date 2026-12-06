---
id: PT-2
title: Pi SDK runtime, full ExtensionUIContext, commands, shortcuts, and CLI entry
status: todo
type: feature
priority: high
labels: [runtime]
blocked_by: [PT-1]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:09:43Z
---

Connect @earendil-works/pi-coding-agent in-process via the official SDK so pi-tui provides full Pi functionality (extensions, tools, shortcuts, skills, prompt templates, MCP, codemode, sessions, compaction, and pi-live) inside Vercel tui's runApp loop:

- src/runtime/ui-context.ts: Full ExtensionUIContext implementation (mode: 'tui', hasUI: true) backing select, confirm, input, editor, notify, onTerminalInput, setStatus, setWorkingMessage/Visible/Indicator, setHiddenThinkingLabel, setWidget (string[] and Component factory), setFooter, setHeader, setTitle, custom (inline and overlay with dynamic overlayOptions, nonCapturing, onHandle, blocked), pasteToEditor, setEditorText/getEditorText, addAutocompleteProvider, setEditorComponent/getEditorComponent, theme getters/setters, and getToolsExpanded/setToolsExpanded.
- src/runtime/session-bridge.ts: Initializes AgentSessionRuntime via createAgentSessionRuntime + DefaultResourceLoader (with built-in codemode, tool_search, and MCP extensions matching Pi CLI), binds extensions with our ExtensionUIContext, subscribes to all AgentSessionEvents + pi.events, wires built-in slash commands (/skin, /model, /resume, /tree, /settings, /compact, /new, /fork, /login, /clippy, /help, /quit, plus extension commands and !bash), wires Pi keybindings & extension shortcuts, and wraps Pi's exported selector components (ModelSelectorComponent, SessionSelectorComponent, TreeSelectorComponent, SettingsSelectorComponent, LoginDialogComponent, OAuthSelectorComponent, ThemeSelectorComponent, ThinkingSelectorComponent) through the pi-tui bridge.
- src/cli.ts: Full CLI argument parser supporting --skin <modern|win95>, --demo, --version, --help, plus forwarding Pi session flags (-c/--continue, -r/--resume, --model, --provider, --thinking, --no-session, --cwd, initial prompt), launching tui runApp({ mouse: true, view, keys }), handling graceful shutdown/dispose and terminal restoration.

## Acceptance criteria

- [ ] src/runtime/ui-context.ts implements the full ExtensionUIContext contract including custom overlays, widgets, custom editors, and dialogs
- [ ] src/runtime/session-bridge.ts boots AgentSessionRuntime, streams AgentSessionEvents into AppStore, dispatches slash commands and shortcuts, and hosts Pi's exported selector components via the bridge
- [ ] src/cli.ts runs both live Pi sessions and --demo bootstrap cleanly with --skin, --version, and --help
- [ ] Focused tests verify ExtensionUIContext flows (dialogs, overlays, widgets, custom editor) and CLI parsing; task ci passes
