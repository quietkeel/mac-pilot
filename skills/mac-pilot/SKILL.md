---
name: mac-pilot
description: Control Chrome tabs in the background (reusing real logins without stealing focus) and native macOS apps via MacPilot.app (AXUIElement + ScreenCaptureKit). Use when automating web workflows, debugging console/network, or interacting with desktop apps.
---

# mac-pilot

Fast, zero-focus-stealing **Browser + Native macOS** automation via MCP (`chrome` / `computer`) or `$PATH` CLIs (`chrome-cli` / `computer-cli`).

## 1. Web Automation (`chrome` / `chrome-cli`)
- **Reuse real Chrome logins** in background `✦ AGY` tab group without stealing mouse or window focus.
- **Prefer semantic & tree actions over screenshots**:
  - `chrome-cli open <url>` → opens background tab, returns `tabId`
  - `chrome-cli act <tabId> "<target>" [click|type <text>]` → self-healing AX tree match + local action cache
  - `chrome-cli snap [tabId]` → compact Accessibility tree (`ref=e1..`, pierces Shadow DOM, iframes, & OOPIFs)
  - `chrome-cli click <tabId> <ref|selector|x,y>` / `chrome-cli type <tabId> <ref|selector> <text>`
  - `chrome-cli console [tabId]` / `chrome-cli network [tabId]` / `chrome-cli body <tabId> <requestId>`
  - `chrome-cli dialog <tabId> [accept|dismiss]` / `chrome-cli upload <tabId> <ref> <file>` / `chrome-cli close-group`

## 2. Native macOS App Control (`computer` / `computer-cli`)
- **Tier 1 background AX control** (no focus steal):
  - `computer-cli windows [app]` → list visible windows (`windowId`, `pid`, `title`)
  - `computer-cli snap <App>` → AXUIElement tree (`ref=d1..`)
  - `computer-cli act <App> "<target>" [click|type <text>]` → `AXPress` / `AXSetValue`
  - `computer-cli shot /tmp/win.jpg --app <App>` → single-window `ScreenCaptureKit` capture
- **Fallback CGEvent control** (for custom-drawn/canvas UIs): `click <x,y>`, `type <text>`, `key <combo>`, `pos`.

## 3. Fast-Path (Low-Latency)
- **Minimize LLM round-trips**: Use `action="batch"` with `snapshot_after=true, screenshot_after=false` to chain `click` + `type` + `key` and get the updated AX tree in one tool call.
- On `open_tab` / `navigate` / `act`, pass `snapshot_after=true` (or `--snap` in `chrome-cli`) instead of making a second `snapshot` call.
- Prefer AX trees over screenshots unless visual layout inspection is required.

## 4. Cross-App Macros & Safety
- Record repeatable Chrome + Desktop flows with `macro_start` / `macro_stop` and replay with 0 LLM tokens via `macro_replay`.
- Privacy shield auto-blurs password fields and blocks banking/password-manager domains; confirm with the user before destructive, financial, or external-publish actions.
