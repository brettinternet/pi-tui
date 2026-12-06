#!/usr/bin/env bun
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const command = process.argv[2] ?? "build-local";
if (command === "build-local") {
  mkdirSync(join(process.cwd(), "dist"), { recursive: true });
  console.log("Release script placeholder — implemented in release packaging task.");
  process.exit(existsSync(join(process.cwd(), "src/cli.ts")) ? 0 : 1);
}
console.log(`Unknown release command: ${command}`);
process.exit(1);
