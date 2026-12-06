#!/usr/bin/env bun
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Supported mise-compatible release targets mapped to Bun compile targets. */
export const RELEASE_TARGETS = {
  darwin_arm64: "bun-darwin-arm64",
  darwin_amd64: "bun-darwin-x64",
  linux_amd64: "bun-linux-x64",
  linux_arm64: "bun-linux-arm64",
} as const;

export type ReleaseTarget = keyof typeof RELEASE_TARGETS;

export type ReleaseCommand =
  | {
      command: "build-local";
      version?: string;
    }
  | {
      command: "build";
      version: string;
      target: ReleaseTarget;
      bunTarget: string;
    };

export interface StagedAsset {
  sourcePath: string;
  destRelativePath: string;
}

const VALID_TARGETS = new Set<string>(Object.keys(RELEASE_TARGETS));

/** Strip a leading `v` and whitespace from a release version string. */
export function normalizeVersion(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("Version must not be empty");
  }
  return trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;
}

/** Validate and narrow a release target identifier. */
export function isReleaseTarget(value: string): value is ReleaseTarget {
  return VALID_TARGETS.has(value);
}

/** Return the mise-compatible tar.gz archive filename for a target. */
export function getArchiveName(target: ReleaseTarget): string {
  return `pi-tui_${target}.tar.gz`;
}

function readFlagValue(
  argv: readonly string[],
  index: number,
  flagName: string,
): { value: string; consumedNext: boolean } {
  const current = argv[index];
  const prefix = `${flagName}=`;
  if (current?.startsWith(prefix)) {
    const value = current.slice(prefix.length);
    if (value.length === 0) {
      throw new Error(`Missing value for ${flagName}`);
    }
    return { value, consumedNext: false };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return { value: next, consumedNext: true };
}

/** Parse CLI arguments for `scripts/release.ts`. */
export function parseReleaseArgs(argv: readonly string[]): ReleaseCommand {
  const command = argv[0] ?? "build-local";

  if (command === "build-local") {
    let version: string | undefined;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === undefined) {
        continue;
      }
      if (arg === "--version" || arg.startsWith("--version=")) {
        const parsed = readFlagValue(argv, i, "--version");
        version = normalizeVersion(parsed.value);
        if (parsed.consumedNext) {
          i++;
        }
      } else {
        throw new Error(`Unknown option for build-local: ${arg}`);
      }
    }
    return version !== undefined ? { command: "build-local", version } : { command: "build-local" };
  }

  if (command === "build") {
    let version: string | undefined;
    let target: string | undefined;
    let bunTarget: string | undefined;

    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === undefined) {
        continue;
      }
      if (arg === "--version" || arg.startsWith("--version=")) {
        const parsed = readFlagValue(argv, i, "--version");
        version = normalizeVersion(parsed.value);
        if (parsed.consumedNext) {
          i++;
        }
      } else if (arg === "--target" || arg.startsWith("--target=")) {
        const parsed = readFlagValue(argv, i, "--target");
        target = parsed.value;
        if (parsed.consumedNext) {
          i++;
        }
      } else if (arg === "--bun-target" || arg.startsWith("--bun-target=")) {
        const parsed = readFlagValue(argv, i, "--bun-target");
        bunTarget = parsed.value;
        if (parsed.consumedNext) {
          i++;
        }
      } else {
        throw new Error(`Unknown option for build: ${arg}`);
      }
    }

    if (!version) {
      throw new Error("Missing required --version flag for build");
    }
    if (!target) {
      throw new Error("Missing required --target flag for build");
    }
    if (!isReleaseTarget(target)) {
      throw new Error(
        `Unsupported target "${target}". Expected one of: ${Object.keys(RELEASE_TARGETS).join(", ")}`,
      );
    }

    return {
      command: "build",
      version,
      target,
      bunTarget: bunTarget ?? RELEASE_TARGETS[target],
    };
  }

  throw new Error(`Unknown release command: ${command}`);
}

/** Read package.json version from the repository root. */
export function readPackageVersion(rootDir: string): string {
  const pkgPath = join(rootDir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { version?: string };
  return normalizeVersion(pkg.version ?? "0.1.0");
}

function collectMatchingFiles(
  dirPath: string,
  destDir: string,
  predicate: (name: string) => boolean,
): StagedAsset[] {
  if (!existsSync(dirPath)) {
    return [];
  }
  return readdirSync(dirPath)
    .filter(predicate)
    .sort()
    .map((name) => ({
      sourcePath: join(dirPath, name),
      destRelativePath: join(destDir, name),
    }));
}

/** Discover sibling Pi runtime assets that must be staged beside the compiled executable. */
export function getPiRuntimeAssets(rootDir: string): StagedAsset[] {
  const piPkgDir = join(rootDir, "node_modules", "@earendil-works", "pi-coding-agent");
  const photonWasmPath = join(
    rootDir,
    "node_modules",
    "@silvia-odwyer",
    "photon-node",
    "photon_rs_bg.wasm",
  );

  const assets: StagedAsset[] = [];

  const piPackageJson = join(piPkgDir, "package.json");
  if (existsSync(piPackageJson)) {
    assets.push({ sourcePath: piPackageJson, destRelativePath: "package.json" });
  }

  assets.push(
    ...collectMatchingFiles(
      join(piPkgDir, "dist", "modes", "interactive", "theme"),
      "theme",
      (name) => name.endsWith(".json"),
    ),
  );

  assets.push(
    ...collectMatchingFiles(
      join(piPkgDir, "dist", "modes", "interactive", "assets"),
      "assets",
      (name) => name.endsWith(".png"),
    ),
  );

  const exportHtmlDir = join(piPkgDir, "dist", "core", "export-html");
  for (const filename of ["template.html", "template.css", "template.js"]) {
    const filePath = join(exportHtmlDir, filename);
    if (existsSync(filePath)) {
      assets.push({ sourcePath: filePath, destRelativePath: join("export-html", filename) });
    }
  }

  assets.push(
    ...collectMatchingFiles(join(exportHtmlDir, "vendor"), join("export-html", "vendor"), (name) =>
      name.endsWith(".js"),
    ),
  );

  if (existsSync(photonWasmPath)) {
    assets.push({ sourcePath: photonWasmPath, destRelativePath: "photon_rs_bg.wasm" });
  }

  return assets;
}

/** Stage Pi runtime sibling assets into `outDir`. */
export function stagePiRuntimeAssets(rootDir: string, outDir: string): StagedAsset[] {
  const assets = getPiRuntimeAssets(rootDir);
  for (const asset of assets) {
    const destPath = join(outDir, asset.destRelativePath);
    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(asset.sourcePath, destPath);
  }
  return assets;
}

/** Build the `bun build --compile` command arguments. */
export function buildCompileCommand(options: {
  rootDir: string;
  outFile: string;
  version: string;
  bunTarget?: string;
}): string[] {
  const entrypoints = [join(options.rootDir, "src", "cli.ts")];
  const workerCandidates = [
    join(
      options.rootDir,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "dist",
      "utils",
      "image-resize-worker.js",
    ),
    join(
      options.rootDir,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "dist",
      "extensions",
      "codemode",
      "worker.js",
    ),
  ];

  for (const candidate of workerCandidates) {
    if (existsSync(candidate)) {
      entrypoints.push(candidate);
    }
  }

  const cmd = [
    "bun",
    "build",
    "--compile",
    "--no-compile-autoload-bunfig",
    "--no-compile-autoload-dotenv",
    "--compile-autoload-package-json",
    "--define",
    `__PI_TUI_VERSION__=${JSON.stringify(options.version)}`,
  ];

  if (options.bunTarget) {
    cmd.push(`--target=${options.bunTarget}`);
  }

  cmd.push(...entrypoints, "--outfile", options.outFile);
  return cmd;
}

function runCommand(cmd: readonly string[], cwd: string): string {
  const result = Bun.spawnSync([...cmd], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = result.stdout.toString();
  const stderr = result.stderr.toString();
  if (result.exitCode !== 0) {
    const detail = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
    throw new Error(`Command failed (${result.exitCode}): ${cmd.join(" ")}\n${detail}`);
  }
  return stdout;
}

function createTarGzArchive(stageDir: string, archivePath: string, cwd: string): void {
  const topLevelEntries = readdirSync(stageDir).sort();
  if (!topLevelEntries.includes("pi-tui")) {
    throw new Error(`Staging directory ${stageDir} is missing top-level pi-tui binary`);
  }
  mkdirSync(dirname(archivePath), { recursive: true });
  runCommand(["tar", "-czf", archivePath, "-C", stageDir, ...topLevelEntries], cwd);

  const listing = runCommand(["tar", "-tzf", archivePath], cwd)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!listing.includes("pi-tui")) {
    throw new Error(`Archive ${archivePath} does not contain top-level pi-tui executable`);
  }
}

/** Recompute `checksums.txt` for all `pi-tui_*.tar.gz` archives in `releaseDir`. */
export function updateChecksumsFile(releaseDir: string): string {
  const archives = readdirSync(releaseDir)
    .filter((name) => name.startsWith("pi-tui_") && name.endsWith(".tar.gz"))
    .sort();

  const lines = archives.map((name) => {
    const data = readFileSync(join(releaseDir, name));
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(data);
    return `${hasher.digest("hex")}  ${name}`;
  });

  const checksumsPath = join(releaseDir, "checksums.txt");
  writeFileSync(checksumsPath, lines.length > 0 ? `${lines.join("\n")}\n` : "", "utf-8");
  return checksumsPath;
}

function buildLocal(rootDir: string, version: string): void {
  const outDir = join(rootDir, "dist");
  const outFile = join(outDir, "pi-tui");
  mkdirSync(outDir, { recursive: true });

  const compileCmd = buildCompileCommand({ rootDir, outFile, version });
  runCommand(compileCmd, rootDir);
  chmodSync(outFile, 0o755);

  const staged = stagePiRuntimeAssets(rootDir, outDir);
  console.log(`Built ${outFile} (v${version}) with ${staged.length} staged Pi runtime assets.`);
}

function buildReleaseArchive(
  rootDir: string,
  options: { version: string; target: ReleaseTarget; bunTarget: string },
): void {
  const stageDir = join(rootDir, "dist", "stage", options.target);
  const releaseDir = join(rootDir, "dist", "release");
  const outFile = join(stageDir, "pi-tui");
  const archivePath = join(releaseDir, getArchiveName(options.target));

  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  mkdirSync(releaseDir, { recursive: true });

  const compileCmd = buildCompileCommand({
    rootDir,
    outFile,
    version: options.version,
    bunTarget: options.bunTarget,
  });
  runCommand(compileCmd, rootDir);
  chmodSync(outFile, 0o755);

  const staged = stagePiRuntimeAssets(rootDir, stageDir);
  createTarGzArchive(stageDir, archivePath, rootDir);
  const checksumsPath = updateChecksumsFile(releaseDir);

  console.log(
    `Packaged ${archivePath} (v${options.version}, ${options.bunTarget}, ${staged.length} assets) and updated ${checksumsPath}.`,
  );
}

if (import.meta.main) {
  const rootDir = resolve(process.cwd());
  try {
    const parsed = parseReleaseArgs(process.argv.slice(2));
    if (parsed.command === "build-local") {
      const version = parsed.version ?? readPackageVersion(rootDir);
      buildLocal(rootDir, version);
    } else {
      buildReleaseArchive(rootDir, parsed);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`release error: ${message}`);
    process.exit(1);
  }
}
