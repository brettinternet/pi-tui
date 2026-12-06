---
id: PT-9
title: Support Pi keybindings (Alt+P model selector) and slash command autocomplete
status: done
type: feature
priority: high
labels: [ux]
created: 2026-12-06T18:44:25Z
updated: 2026-12-06T18:55:05Z
---

Load Pi KeybindingsManager from <agentDir>/keybindings.json (calling @earendil-works/pi-tui setKeybindings) so Alt+P model selection, model/thinking cycling, session shortcuts, and Ctrl+P/Ctrl+N list navigation work identically to Pi. Add Pi-compatible slash command & argument autocomplete above the composer in both Modern and Pi 95 skins.

## Acceptance criteria

- [ ] pitui loads <agentDir>/keybindings.json via Pi KeybindingsManager and dispatches app.model.select (e.g. Alt+P), model/thinking cycling, and session shortcuts identically to Pi
- [ ] Typing / in the composer opens fuzzy slash-command and argument autocomplete backed by Pi's CombinedAutocompleteProvider (built-in, pitui, prompt templates, extension commands + getArgumentCompletions, and skills) in both Modern and Pi 95 skins
- [ ] Up/Down/Ctrl+P/Ctrl+N, Tab completion (keeping cursor at end), Enter execution/completion, Escape dismissal, and mouse selection work cleanly and pass task ci
