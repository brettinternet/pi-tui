import { describe, expect, test } from "bun:test";
import { formatHelp, parseCliArgs } from "../src/cli.ts";
import { VERSION } from "../src/version.ts";

describe("cli scaffold", () => {
  test("parses skin and demo flags", () => {
    expect(parseCliArgs(["--skin", "win95", "--demo"])).toEqual({
      help: false,
      version: false,
      skin: "win95",
      demo: true,
      piArgs: [],
    });
    expect(parseCliArgs(["--skin=modern", "-v"])).toEqual({
      help: false,
      version: true,
      skin: "modern",
      demo: false,
      piArgs: ["-v"],
    });
  });

  test("help includes version and skin options", () => {
    const help = formatHelp();
    expect(help).toContain(`pitui v${VERSION}`);
    expect(help).toContain("--skin");
  });
});
