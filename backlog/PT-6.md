---
id: PT-6
title: Native release packaging, CI verification, and publish v0.1.0 GitHub release
status: done
type: feature
priority: high
labels: [release]
blocked_by: [PT-5]
created: 2026-12-06T08:09:43Z
updated: 2026-12-06T08:56:43Z
---

Implement standalone release packaging compatible with mise (mise use -g github:brettinternet/pi-tui) and publish the verified v0.1.0 GitHub release:

- scripts/release.ts: Uses 'bun build --compile --no-compile-autoload-bunfig --no-compile-autoload-dotenv --compile-autoload-package-json' to compile pi-tui (including Pi workers if present) into a standalone binary, stages required Pi runtime assets alongside the binary (package.json, theme/*.json, assets/*.png, export-html/*, photon_rs_bg.wasm when present), packages mise-compatible archives (pi-tui_<version>_<os>_<arch>.tar.gz), generates SHA256 checksums, and supports 'build-local' and 'build --version --target --bun-target'.
- Verify local compiled binary works (./dist/pi-tui --version, ./dist/pi-tui --help, and Taskfile build/smoke targets).
- Ensure .github/workflows/ci.yaml and .github/workflows/release.yaml pass completely on GitHub Actions, push main, tag v0.1.0, watch the Release workflow build all targets and publish GitHub release assets + checksums, and verify asset listing via 'gh release view v0.1.0'.

## Acceptance criteria

- [x] scripts/release.ts compiles a working local standalone binary with staged Pi runtime assets and creates mise-compatible tar.gz release archives
  Evidence: scripts/release.ts compiles standalone binary with 11 staged Pi runtime assets and creates mise-compatible pi-tui_<target>.tar.gz archives + checksums.txt (verified via task build, tar -tzf, and test/release.test.ts)
- [x] Local compiled binary passes --version, --help, and smoke checks, and task build + task ci pass cleanly
  Evidence: Verified ./dist/pi-tui --version/--help, extracted standalone darwin_arm64 tarball run from / without node_modules, and task ci (59/59 tests) + task build pass on main
- [x] GitHub CI passes green on main and v0.1.0 GitHub release is published with platform archives and checksums.txt verified via gh release view
  Evidence: GitHub Actions CI run 47630307644 and Release run 47630351377 passed green; v0.1.0 published at https://github.com/brettinternet/pi-tui/releases/tag/v0.1.0 with all 4 platform archives and checksums.txt verified via gh release view v0.1.0
