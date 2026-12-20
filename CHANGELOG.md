# Changelog

All notable changes to **mac-pilot** are documented in this file.

## [3.0.0] - 2026-12-20

### Added
- **Unified Browser + Native macOS Engine**: Single authenticated Bun daemon (`127.0.0.1:19222`) routing both Chrome MV3 CDP and native `MacPilot.app` (`Swift 6 AXUIElement` + `ScreenCaptureKit`).
- **Tier-1 Background Native App Control**: `list_windows`, `snapshot(app)` (`ref=d1..`), `click_ref` (`AXPress`), `type_ref` (`AXValue`), and single-window `ScreenCaptureKit` capture without stealing cursor or window focus.
- **Privacy Shield & Human Takeover HUD**: Automatic Gaussian blur for password/credit-card fields across light DOM, Shadow DOM, same-origin iframes, and OOPIFs; `get_dom` masking; sensitive domain & `file://` blocklist; floating `⏸ 暂停 / ▶ 继续` takeover pill on both Chrome and macOS desktop.
- **Semantic `act()` & Cross-App 0-Token Macros**: AX scoring with single dynamic retry, 500-entry LRU atomic action cache, and cross-app `macro_start` / `macro_replay` across Chrome and macOS apps.
- **20-Agent Conflict-Aware Installer**: Auto-configures Antigravity, Gemini CLI, Qwen Code, Copilot CLI, Pi, OpenCode, Cursor, Claude Desktop, Windsurf, Grok CLI, Kimi Code, Goose, and MiniMax Code; avoids MCP collisions with native Claude Code and Codex plugins while exposing `$PATH` CLIs (`chrome-cli`, `computer-cli`) for all 20 clients.
- **Security & RunLoop Hardening**: 256-bit Bearer token (`mode 0600`), TOFU Chrome extension origin pinning on `WS /ext`, dedicated `NSApplication.shared.run()` AppKit loop with non-blocking async stdio dispatch, `TransientType`/`ConcealedType` pasteboard protection, and isolated `MAC_PILOT_CONFIG_DIR` test suites.
