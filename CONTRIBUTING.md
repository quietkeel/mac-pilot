# Contributing to mac-pilot

Thank you for helping improve **mac-pilot**!

## Prerequisites

- macOS 14+ (Apple Silicon recommended)
- Xcode / Swift 6 toolchain (`swift --version`)
- [Bun](https://bun.sh) >= 1.1.0 (`bun --version`)
- Google Chrome (for MV3 extension testing)

## Local Development

```bash
git clone https://github.com/quietkeel/mac-pilot.git
cd mac-pilot

# 1. Build and ad-hoc sign MacPilot.app
bun run build:app

# 2. Pack Chrome MV3 extension zip
bun run pack:extension

# 3. Run all 6 isolated test suites
bun test

# 4. Verify local daemon, token, PATH CLIs, and extension health
bun run doctor
```

## Notes for Pull Requests

- Keep tests isolated via `MAC_PILOT_CONFIG_DIR` and temporary `HOME` directories so `bun test` never mutates real `~/.config/mac-pilot/` state.
- Avoid hardcoded user paths; derive repository paths from `PROJECT_ROOT` (`packages/core/protocol.ts`).
- Run `bun test` before submitting your PR.
