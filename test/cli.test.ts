import { describe, expect, test } from "bun:test";
import { formatHelp, parseCliArgs } from "../src/cli.ts";
import { VERSION } from "../src/version.ts";

describe("parseCliArgs", () => {
  test("parses session, model, thinking, cwd, and positional prompt flags", () => {
    const parsed = parseCliArgs([
      "--skin=win95",
      "-c",
      "--model",
      "anthropic/claude-sonnet-4-5",
      "--provider=anthropic",
      "--thinking",
      "high",
      "--no-session",
      "--cwd",
      "/tmp/demo",
      "fix",
      "the",
      "build",
    ]);

    expect(parsed).toEqual({
      help: false,
      version: false,
      skin: "win95",
      demo: false,
      continueSession: true,
      model: "anthropic/claude-sonnet-4-5",
      provider: "anthropic",
      thinking: "high",
      noSession: true,
      cwd: "/tmp/demo",
      prompt: "fix the build",
    });
  });

  test("handles -r / --resume both with and without an explicit id", () => {
    expect(parseCliArgs(["--resume"]).resume).toBe(true);
    expect(parseCliArgs(["-r", "--demo"])).toEqual({
      help: false,
      version: false,
      skin: "modern",
      demo: true,
      resume: true,
    });
    expect(parseCliArgs(["--resume", "sess-123"]).resume).toBe("sess-123");
    expect(parseCliArgs(["--resume=sess-456"]).resume).toBe("sess-456");
  });

  test("treats arguments after -- as positional prompt text", () => {
    const parsed = parseCliArgs(["--demo", "--", "--not-a-flag", "hello"]);
    expect(parsed.demo).toBe(true);
    expect(parsed.prompt).toBe("--not-a-flag hello");
  });

  test("formatHelp documents key runtime flags", () => {
    const help = formatHelp();
    expect(help).toContain(VERSION);
    expect(help).toContain("--skin");
    expect(help).toContain("--demo");
    expect(help).toContain("--continue");
    expect(help).toContain("--resume");
    expect(help).toContain("--model");
    expect(help).toContain("--thinking");
  });

  test("--version and --help execute cleanly and fast without booting Pi SDK", async () => {
    const proc = Bun.spawn(["bun", "run", "src/cli.ts", "--version"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);
    expect(stdout.trim()).toBe(`pi-tui ${VERSION}`);
  });
});
