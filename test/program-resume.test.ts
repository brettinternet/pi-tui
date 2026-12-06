import { describe, expect, test } from "bun:test";
import {
  buildPituiResumeArgv,
  computeOsc7577Mac,
  createProgramResumeReporter,
  encodeOsc7577Clear,
  encodeOsc7577Report,
  OSC7577_ENV_VAR,
  resolvePituiCommandPrefix,
} from "../src/runtime/program-resume.ts";

describe("OSC 7577 Program Resume Protocol", () => {
  test("matches official OSC 7577 specification test vectors", () => {
    const token = "dummy-token-replace-me";

    // Spec example 1: Neovim session report
    const nvimReport = encodeOsc7577Report({
      pid: 74877,
      time: 1795543200,
      argv: ["nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"],
      token,
    });
    expect(nvimReport).toBe(
      "\x1b]7577;pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b\x1b\\",
    );

    // Spec example 2: clear=1
    const clearReport = encodeOsc7577Clear({
      pid: 74877,
      time: 1795543200,
      token,
    });
    expect(clearReport).toBe(
      "\x1b]7577;pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93\x1b\\",
    );

    // Spec example 3: lazygit with cwd
    const lazygitReport = encodeOsc7577Report({
      pid: 74877,
      time: 1795543200,
      argv: ["lazygit"],
      cwd: "/home/user/src/project",
      token,
    });
    expect(lazygitReport).toBe(
      "\x1b]7577;pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1\x1b\\",
    );

    // Spec example 4: resume-wrap
    const wrapReport = encodeOsc7577Report({
      pid: 90412,
      time: 1795543200,
      argv: ["resume-wrap", "ssh", "devbox"],
      token,
    });
    expect(wrapReport).toBe(
      "\x1b]7577;pid=90412:time=1795543200:argv=cmVzdW1lLXdyYXA=,c3No,ZGV2Ym94:mac=e76149d0ba54a83570ffab0583867dacdfa23928ba9d18604f0badea88b62b65\x1b\\",
    );

    // MAC helper uses plain SHA-256(body + ":" + token)
    expect(computeOsc7577Mac("pid=74877:time=1795543200:clear=1", token)).toBe(
      "c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93",
    );
  });

  test("rejects invalid argv[0], relative cwd, control characters, and oversized sequences", () => {
    const token = "abcdefghijklmnopqrstuv";

    expect(encodeOsc7577Report({ pid: 100, time: 1700000000, argv: [], token })).toBeNull();
    expect(
      encodeOsc7577Report({ pid: 100, time: 1700000000, argv: ["./pitui"], token }),
    ).toBeNull();
    expect(encodeOsc7577Report({ pid: 100, time: 1700000000, argv: ["-pitui"], token })).toBeNull();
    expect(
      encodeOsc7577Report({
        pid: 100,
        time: 1700000000,
        argv: ["pitui"],
        cwd: "relative/dir",
        token,
      }),
    ).toBeNull();
    expect(
      encodeOsc7577Report({
        pid: 100,
        time: 1700000000,
        argv: ["pitui", "line1\nline2"],
        token,
      }),
    ).toBeNull();
    expect(
      encodeOsc7577Report({
        pid: 100,
        time: 1700000000,
        argv: ["pitui", ...Array.from({ length: 64 }, (_, i) => `a${i}`)],
        token,
      }),
    ).toBeNull();
    expect(
      encodeOsc7577Report({
        pid: 100,
        time: 1700000000,
        argv: ["pitui", "x".repeat(1600)],
        token,
      }),
    ).toBeNull();
  });

  test("strips OSC7577_TOKEN from env, deduplicates, reasserts, and clears invalid updates", () => {
    const token = "secret-token-0123456789abcdef";
    const env: NodeJS.ProcessEnv = { [OSC7577_ENV_VAR]: token, PATH: "/usr/bin" };
    const writes: string[] = [];
    let currentMs = 1_795_543_200_000;

    const reporter = createProgramResumeReporter({
      env,
      pid: 4242,
      now: () => currentMs,
      write: (seq) => writes.push(seq),
    });

    expect(reporter.isEnabled()).toBe(true);
    expect(env[OSC7577_ENV_VAR]).toBeUndefined();

    // Initial report emits once
    expect(reporter.report({ argv: ["pitui", "--skin", "win95"], cwd: "/tmp/work" })).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toContain(token);

    // Duplicate payload is suppressed
    expect(reporter.report({ argv: ["pitui", "--skin", "win95"], cwd: "/tmp/work" })).toBe(false);
    expect(writes).toHaveLength(1);

    // Reassert (e.g. SIGCONT) forces a fresh report even with same payload, and preserves monotonic time
    currentMs -= 5_000; // simulate clock skew backwards
    expect(reporter.reassert()).toBe(true);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toContain("time=1795543200:");

    // Unreportable command clears active record instead of leaving stale resume state
    currentMs += 10_000;
    expect(reporter.report({ argv: ["pitui", "bad\narg"], cwd: "/tmp/work" })).toBe(false);
    expect(writes).toHaveLength(3);
    expect(writes[2]).toContain(":clear=1:mac=");

    // Clear when already cleared is a no-op
    expect(reporter.clear()).toBe(false);
    expect(writes).toHaveLength(3);
  });

  test("resolves command prefix for compiled binaries and script invocations", () => {
    expect(
      resolvePituiCommandPrefix({
        execPath: "/Users/me/.local/share/mise/installs/pitui/0.3.0/pitui",
        scriptPath: "/$bunfs/root/pitui",
        which: (cmd) => (cmd === "pitui" ? "/Users/me/.local/share/mise/shims/pitui" : null),
      }),
    ).toEqual(["pitui"]);

    expect(
      resolvePituiCommandPrefix({
        execPath: "/opt/custom/pitui",
        scriptPath: "/$bunfs/root/pitui",
        which: () => null,
      }),
    ).toEqual(["/opt/custom/pitui"]);

    expect(
      resolvePituiCommandPrefix({
        execPath: "/usr/local/bin/bun",
        scriptPath: "/Users/me/dev/pitui/src/cli.ts",
        which: (cmd) => (cmd === "bun" ? "/usr/local/bin/bun" : null),
      }),
    ).toEqual(["bun", "/Users/me/dev/pitui/src/cli.ts"]);
  });

  test("builds idempotent pitui resume argv preserving skin, session, and config flags", () => {
    expect(
      buildPituiResumeArgv({
        commandPrefix: ["pitui"],
        skin: "win95",
        sessionFile: "/tmp/sessions/abc.jsonl",
        agentDir: "/tmp/agent",
        offline: true,
        noMcp: true,
        tools: ["read", "bash"],
        extensions: ["./ext.ts"],
      }),
    ).toEqual([
      "pitui",
      "--skin",
      "win95",
      "--session",
      "/tmp/sessions/abc.jsonl",
      "--agent-dir",
      "/tmp/agent",
      "--offline",
      "--no-mcp",
      "--tools",
      "read,bash",
      "--extension",
      "./ext.ts",
    ]);

    expect(
      buildPituiResumeArgv({
        commandPrefix: ["pitui"],
        skin: "modern",
        demo: true,
        sessionFile: "/tmp/ignored.jsonl",
      }),
    ).toEqual(["pitui", "--demo"]);

    expect(
      buildPituiResumeArgv({
        commandPrefix: ["pitui"],
        skin: "modern",
        noSession: true,
        sessionFile: "/tmp/ignored.jsonl",
      }),
    ).toEqual(["pitui", "--no-session"]);
  });
});
