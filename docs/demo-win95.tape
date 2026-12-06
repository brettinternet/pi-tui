# Record from repo root: task docs:demo
Output docs/demo-win95.gif

Set Shell "bash"
Set FontSize 15
Set Width 1240
Set Height 720
Set Padding 10
Set BorderRadius 8
Set Theme { "name": "PituiWin95", "black": "#0a0b0f", "red": "#f43f5e", "green": "#10b981", "yellow": "#f59e0b", "blue": "#3b82f6", "magenta": "#8b5cf6", "cyan": "#06b6d4", "white": "#eef0f6", "brightBlack": "#5f667a", "brightRed": "#fb7185", "brightGreen": "#34d399", "brightYellow": "#fbbf24", "brightBlue": "#60a5fa", "brightMagenta": "#a78bfa", "brightCyan": "#22d3ee", "brightWhite": "#ffffff", "background": "#0a0b0f", "foreground": "#eef0f6", "selectionBackground": "#000080", "cursor": "#ffffff" }
Set TypingSpeed 40ms
Set Framerate 20

Hide
Type "mise exec bun -- bun run src/cli.ts --demo --skin win95"
Enter
Sleep 450ms
Show

# Watch Win95 teal desktop, PI.EXE, Flying Files progress dialog, streaming, and Clippy
Sleep 3.5s

# Launch Voice.exe (braille oscilloscope + LED VU meters) + Clippy listening & lip-syncing
Ctrl+L
Sleep 4.8s
Ctrl+L
Sleep 500ms

# Clippy confirmation dialog ("It looks like you're trying to...")
Type "/confirm"
Enter
Sleep 1.6s
Enter
Sleep 600ms

# Win95 Disk Defragmenter compaction block map
Type "/compact"
Enter
Sleep 2.1s

# Live transition: diagonal aurora dissolve into Modern, then CRT collapse back into Pi 95
Type "/skin modern"
Enter
Sleep 1.3s
Type "/skin win95"
Enter
Sleep 1.5s

Hide
Ctrl+C
Sleep 500ms
