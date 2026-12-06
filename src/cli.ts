#!/usr/bin/env bun
import { VERSION } from "./version.ts";

export function parseCliArgs(argv: readonly string[]): {
  help: boolean;
  version: boolean;
  skin: "modern" | "win95";
  demo: boolean;
} {
  let help = false;
  let version = false;
  let skin: "modern" | "win95" = "modern";
  let demo = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "-v" || arg === "--version") {
      version = true;
    } else if (arg === "--demo") {
      demo = true;
    } else if (arg === "--skin") {
      const next = argv[i + 1];
      if (next === "modern" || next === "win95") {
        skin = next;
        i++;
      }
    } else if (arg?.startsWith("--skin=")) {
      const value = arg.slice("--skin=".length);
      if (value === "modern" || value === "win95") {
        skin = value;
      }
    }
  }

  return { help, version, skin, demo };
}

export function formatHelp(): string {
  return [
    `pi-tui v${VERSION} — Animated terminal UI for Pi`,
    "",
    "Usage: pi-tui [options]",
    "",
    "Options:",
    "  --skin <modern|win95>  Select initial UI skin (default: modern)",
    "  --demo                 Launch interactive animated showcase without API calls",
    "  -v, --version          Print version and exit",
    "  -h, --help             Show this help message",
  ].join("\n");
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.version) {
    console.log(`pi-tui ${VERSION}`);
    process.exit(0);
  }
  if (args.help) {
    console.log(formatHelp());
    process.exit(0);
  }
  console.log(`pi-tui v${VERSION} scaffold (skin=${args.skin}, demo=${args.demo})`);
}
