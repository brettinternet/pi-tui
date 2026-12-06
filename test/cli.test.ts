import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs as piParseArgs } from "@earendil-works/pi-coding-agent";
import {
  buildBridgeOptionsFromPiArgs,
  delegateToPiMain,
  detectPiSubcommand,
  extractAgentDirArg,
  formatHelp,
  normalizePiArgs,
  PI_SUBCOMMANDS,
  parseCliArgs,
  shouldDelegateToPiMain,
} from "../src/cli.ts";
import { VERSION } from "../src/version.ts";

describe("pitui CLI argument extraction and Pi forwarding", () => {
  test("extracts only pitui-specific flags and preserves all Pi flags, @files, and positionals", () => {
    const parsed = parseCliArgs([
      "--skin=win95",
      "--cwd",
      "/tmp/demo",
      "-c",
      "--model",
      "anthropic/opus-5.5",
      "--provider=anthropic",
      "--thinking",
      "high",
      "--no-session",
      "--live-transcript-limit",
      "8",
      "@README.md",
      "fix",
      "the",
      "build",
    ]);

    expect(parsed).toEqual({
      help: false,
      version: false,
      skin: "win95",
      demo: false,
      cwd: "/tmp/demo",
      piArgs: [
        "-c",
        "--model",
        "anthropic/opus-5.5",
        "--provider=anthropic",
        "--thinking",
        "high",
        "--no-session",
        "--live-transcript-limit",
        "8",
        "@README.md",
        "fix",
        "the",
        "build",
      ],
    });
  });

  test("preserves everything after -- verbatim without extracting pitui flags", () => {
    const parsed = parseCliArgs(["--demo", "--", "--skin", "win95", "--cwd", "/tmp", "-h"]);
    expect(parsed.demo).toBe(true);
    expect(parsed.skin).toBe("modern");
    expect(parsed.cwd).toBeUndefined();
    expect(parsed.help).toBe(false);
    expect(parsed.piArgs).toEqual(["--", "--skin", "win95", "--cwd", "/tmp", "-h"]);
  });

  test("normalizes --flag=value for known Pi value flags and parses both --model forms cleanly", () => {
    const spaceForm = piParseArgs(
      normalizePiArgs(["--model", "anthropic/opus-5.5", "--thinking", "high"]),
    );
    const equalsForm = piParseArgs(
      normalizePiArgs(["--model=anthropic/opus-5.5", "--thinking=high"]),
    );

    expect(spaceForm.model).toBe("anthropic/opus-5.5");
    expect(spaceForm.thinking).toBe("high");
    expect(equalsForm.model).toBe("anthropic/opus-5.5");
    expect(equalsForm.thinking).toBe("high");
  });

  test("forwards all Pi CLI options and dynamic extension flags into bridge options", () => {
    const cli = parseCliArgs([
      "--skin",
      "win95",
      "--cwd=/tmp/project",
      "--agent-dir=./custom-agent",
      "--model=anthropic/opus-5.5",
      "--provider=anthropic",
      "--api-key=test-key",
      "--thinking=xhigh",
      "--models=anthropic/opus-5.5,openai/gpt-5",
      "--system-prompt=sys",
      "--append-system-prompt=extra1",
      "--append-system-prompt",
      "extra2",
      "-c",
      "-r",
      "--session=sess-1",
      "--session-id=sid-2",
      "--fork=fork-3",
      "--session-dir=/tmp/sessions",
      "--no-session",
      "--name=my-session",
      "--tools=read,bash",
      "--exclude-tools=edit",
      "--no-tools",
      "--no-builtin-tools",
      "-e",
      "./ext-a.ts",
      "--extension=./ext-b.ts",
      "--no-extensions",
      "--no-mcp",
      "--skill=./skills",
      "--no-skills",
      "--prompt-template=./prompts",
      "--no-prompt-templates",
      "--theme=./theme.json",
      "--use-theme=dark",
      "--no-themes",
      "--no-context-files",
      "--offline",
      "--verbose",
      "--approve",
      "--live-transcript-limit",
      "8",
      "--custom-ext=enabled",
      "--flag-only",
      "@src/cli.ts",
      "ship",
      "it",
    ]);

    const agentDirResult = extractAgentDirArg(cli.piArgs);
    expect(agentDirResult.kind).toBe("ok");
    if (agentDirResult.kind !== "ok") {
      throw new Error("Expected ok agentDirResult");
    }
    expect(agentDirResult.agentDir).toBe(resolve("./custom-agent"));

    const parsedPi = piParseArgs(agentDirResult.args);
    expect(parsedPi.diagnostics).toEqual([]);

    const bridgeOpts = buildBridgeOptionsFromPiArgs(parsedPi, {
      cwd: cli.cwd,
      agentDir: agentDirResult.agentDir,
      skin: cli.skin,
      demo: cli.demo,
    });

    expect(bridgeOpts.skin).toBe("win95");
    expect(bridgeOpts.cwd).toBe("/tmp/project");
    expect(bridgeOpts.agentDir).toBe(resolve("./custom-agent"));
    expect(bridgeOpts.model).toBe("anthropic/opus-5.5");
    expect(bridgeOpts.provider).toBe("anthropic");
    expect(bridgeOpts.apiKey).toBe("test-key");
    expect(bridgeOpts.thinking).toBe("xhigh");
    expect(bridgeOpts.models).toEqual(["anthropic/opus-5.5", "openai/gpt-5"]);
    expect(bridgeOpts.systemPrompt).toBe("sys");
    expect(bridgeOpts.appendSystemPrompt).toEqual(["extra1", "extra2"]);
    expect(bridgeOpts.continueSession).toBe(true);
    expect(bridgeOpts.resume).toBe(true);
    expect(bridgeOpts.session).toBe("sess-1");
    expect(bridgeOpts.sessionId).toBe("sid-2");
    expect(bridgeOpts.fork).toBe("fork-3");
    expect(bridgeOpts.sessionDir).toBe("/tmp/sessions");
    expect(bridgeOpts.noSession).toBe(true);
    expect(bridgeOpts.name).toBe("my-session");
    expect(bridgeOpts.tools).toEqual(["read", "bash"]);
    expect(bridgeOpts.excludeTools).toEqual(["edit"]);
    expect(bridgeOpts.noTools).toBe(true);
    expect(bridgeOpts.noBuiltinTools).toBe(true);
    expect(bridgeOpts.extensions).toEqual(["./ext-a.ts", "./ext-b.ts"]);
    expect(bridgeOpts.noExtensions).toBe(true);
    expect(bridgeOpts.noMcp).toBe(true);
    expect(bridgeOpts.skills).toEqual(["./skills"]);
    expect(bridgeOpts.noSkills).toBe(true);
    expect(bridgeOpts.promptTemplates).toEqual(["./prompts"]);
    expect(bridgeOpts.noPromptTemplates).toBe(true);
    expect(bridgeOpts.themes).toEqual(["./theme.json"]);
    expect(bridgeOpts.useTheme).toBe("dark");
    expect(bridgeOpts.noThemes).toBe(true);
    expect(bridgeOpts.noContextFiles).toBe(true);
    expect(bridgeOpts.offline).toBe(true);
    expect(bridgeOpts.verbose).toBe(true);
    expect(bridgeOpts.projectTrustOverride).toBe(true);
    expect(bridgeOpts.fileArgs).toEqual(["src/cli.ts"]);
    expect(bridgeOpts.messages).toEqual(["ship", "it"]);
    expect(bridgeOpts.unknownFlags?.get("live-transcript-limit")).toBe("8");
    expect(bridgeOpts.unknownFlags?.get("custom-ext")).toBe("enabled");
    expect(bridgeOpts.unknownFlags?.get("flag-only")).toBe(true);
  });

  test("returns error when --agent-dir is missing a directory value", () => {
    const res = extractAgentDirArg(["--agent-dir"]);
    expect(res).toEqual({ kind: "error", message: "--agent-dir requires a directory" });
  });

  test("detects and delegates all Pi subcommands including subcommand --help", () => {
    for (const sub of PI_SUBCOMMANDS) {
      const parsed = parseCliArgs([sub, "--help"]);
      expect(parsed.subcommand).toBe(sub);
      expect(parsed.help).toBe(false);
      expect(shouldDelegateToPiMain(parsed, { stdinIsTTY: true, stdoutIsTTY: true })).toBe(true);
    }

    expect(detectPiSubcommand(["--agent-dir", "/tmp/agent", "auth", "--help"])).toBe("auth");
    expect(detectPiSubcommand(["--offline", "mcp", "list"])).toBe("mcp");
    expect(detectPiSubcommand(["--model", "anthropic/opus-5.5"])).toBeUndefined();
  });

  test("delegates non-interactive Pi modes and non-TTY invocations, but keeps --help/--version/--demo local", () => {
    const tty = { stdinIsTTY: true, stdoutIsTTY: true };
    const nonTty = { stdinIsTTY: false, stdoutIsTTY: false };

    expect(shouldDelegateToPiMain(parseCliArgs(["-p", "hello"]), tty)).toBe(true);
    expect(shouldDelegateToPiMain(parseCliArgs(["--print", "hello"]), tty)).toBe(true);
    expect(shouldDelegateToPiMain(parseCliArgs(["--mode", "json", "hello"]), tty)).toBe(true);
    expect(shouldDelegateToPiMain(parseCliArgs(["--mode=rpc"]), tty)).toBe(true);
    expect(shouldDelegateToPiMain(parseCliArgs(["--export=session.jsonl"]), tty)).toBe(true);
    expect(shouldDelegateToPiMain(parseCliArgs(["--list-models"]), tty)).toBe(true);
    expect(shouldDelegateToPiMain(parseCliArgs(["--list-models=claude"]), tty)).toBe(true);

    // Interactive TTY stays in pitui
    expect(shouldDelegateToPiMain(parseCliArgs(["--model", "anthropic/opus-5.5"]), tty)).toBe(
      false,
    );
    // Non-TTY delegates to Pi print mode unless --demo, --help, or --version
    expect(shouldDelegateToPiMain(parseCliArgs(["--model", "anthropic/opus-5.5"]), nonTty)).toBe(
      true,
    );
    expect(shouldDelegateToPiMain(parseCliArgs(["--demo"]), nonTty)).toBe(false);
    expect(shouldDelegateToPiMain(parseCliArgs(["--help"]), nonTty)).toBe(false);
    expect(shouldDelegateToPiMain(parseCliArgs(["--version"]), nonTty)).toBe(false);
  });

  test("delegateToPiMain applies --cwd and passes normalized args to Pi main()", async () => {
    const originalCwd = process.cwd();
    const tempDir = mkdtempSync(join(tmpdir(), "pitui-cwd-"));
    let receivedArgs: string[] = [];
    let observedCwd = "";

    try {
      const code = await delegateToPiMain(
        ["-p", "--model=anthropic/opus-5.5", "hello"],
        tempDir,
        async (args) => {
          receivedArgs = args;
          observedCwd = process.cwd();
        },
      );
      expect(code).toBe(0);
      expect(receivedArgs).toEqual(["-p", "--model", "anthropic/opus-5.5", "hello"]);
      expect(realpathSync(observedCwd)).toBe(realpathSync(tempDir));
    } finally {
      process.chdir(originalCwd);
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("formatHelp documents pitui and forwarded Pi flags", () => {
    const help = formatHelp();
    expect(help).toContain(`pitui v${VERSION}`);
    expect(help).toContain("--skin");
    expect(help).toContain("--demo");
    expect(help).toContain("--cwd");
    expect(help).toContain("--model");
    expect(help).toContain("--thinking");
    expect(help).toContain("auth|mcp");
  });

  test("--version and --help execute cleanly and fast without booting Pi SDK", async () => {
    const versionProc = Bun.spawn(["bun", "run", "src/cli.ts", "--version"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const versionStdout = await new Response(versionProc.stdout).text();
    expect(await versionProc.exited).toBe(0);
    expect(versionStdout.trim()).toBe(`pitui ${VERSION}`);

    const helpProc = Bun.spawn(["bun", "run", "src/cli.ts", "--help"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const helpStdout = await new Response(helpProc.stdout).text();
    expect(await helpProc.exited).toBe(0);
    expect(helpStdout).toContain(`pitui v${VERSION}`);
  });
});
