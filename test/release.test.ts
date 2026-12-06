import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildCompileCommand,
  getArchiveName,
  normalizeVersion,
  parseReleaseArgs,
  RELEASE_TARGETS,
  updateChecksumsFile,
} from "../scripts/release.ts";

describe("release packaging helpers", () => {
  test("parses build-local and build arguments with version normalization and default bun target", () => {
    expect(parseReleaseArgs([])).toEqual({ command: "build-local" });
    expect(parseReleaseArgs(["build-local", "--version", "v0.1.0"])).toEqual({
      command: "build-local",
      version: "0.1.0",
    });
    expect(parseReleaseArgs(["build", "--version", "v0.1.0", "--target", "darwin_arm64"])).toEqual({
      command: "build",
      version: "0.1.0",
      target: "darwin_arm64",
      bunTarget: "bun-darwin-arm64",
    });
    expect(
      parseReleaseArgs([
        "build",
        "--version=0.2.0",
        "--target=linux_arm64",
        "--bun-target=bun-linux-arm64",
      ]),
    ).toEqual({
      command: "build",
      version: "0.2.0",
      target: "linux_arm64",
      bunTarget: "bun-linux-arm64",
    });
  });

  test("rejects missing required flags, unsupported targets, and unknown commands", () => {
    expect(() => parseReleaseArgs(["build", "--target", "darwin_arm64"])).toThrow(
      /Missing required --version/,
    );
    expect(() => parseReleaseArgs(["build", "--version", "v0.1.0"])).toThrow(
      /Missing required --target/,
    );
    expect(() =>
      parseReleaseArgs(["build", "--version", "v0.1.0", "--target", "windows_amd64"]),
    ).toThrow(/Unsupported target/);
    expect(() => parseReleaseArgs(["publish"])).toThrow(/Unknown release command/);
    expect(() => normalizeVersion("   ")).toThrow(/must not be empty/);
  });

  test("maps all four release targets to mise-compatible archive names and bun targets", () => {
    expect(RELEASE_TARGETS).toEqual({
      darwin_arm64: "bun-darwin-arm64",
      darwin_amd64: "bun-darwin-x64",
      linux_amd64: "bun-linux-x64",
      linux_arm64: "bun-linux-arm64",
    });
    expect(getArchiveName("darwin_arm64")).toBe("pi-tui_darwin_arm64.tar.gz");
    expect(getArchiveName("darwin_amd64")).toBe("pi-tui_darwin_amd64.tar.gz");
    expect(getArchiveName("linux_amd64")).toBe("pi-tui_linux_amd64.tar.gz");
    expect(getArchiveName("linux_arm64")).toBe("pi-tui_linux_arm64.tar.gz");
  });

  test("constructs bun compile command with required autoload flags, version define, and target", () => {
    const cmd = buildCompileCommand({
      rootDir: process.cwd(),
      outFile: "/tmp/out/pi-tui",
      version: "0.1.0",
      bunTarget: "bun-linux-arm64",
    });

    expect(cmd.slice(0, 8)).toEqual([
      "bun",
      "build",
      "--compile",
      "--no-compile-autoload-bunfig",
      "--no-compile-autoload-dotenv",
      "--compile-autoload-package-json",
      "--define",
      '__PI_TUI_VERSION__="0.1.0"',
    ]);
    expect(cmd).toContain("--target=bun-linux-arm64");
    expect(cmd.slice(-2)).toEqual(["--outfile", "/tmp/out/pi-tui"]);
  });

  test("computes deterministic sha256 checksums for pi-tui_*.tar.gz archives", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "pi-tui-checksums-"));
    try {
      writeFileSync(join(tempDir, "pi-tui_linux_amd64.tar.gz"), "linux-payload");
      writeFileSync(join(tempDir, "pi-tui_darwin_arm64.tar.gz"), "darwin-payload");
      writeFileSync(join(tempDir, "notes.md"), "ignored");

      const checksumsPath = updateChecksumsFile(tempDir);
      const lines = readFileSync(checksumsPath, "utf-8").trim().split("\n");
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/^[a-f0-9]{64} {2}pi-tui_darwin_arm64\.tar\.gz$/);
      expect(lines[1]).toMatch(/^[a-f0-9]{64} {2}pi-tui_linux_amd64\.tar\.gz$/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
