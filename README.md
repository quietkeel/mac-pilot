<div align="center">

<img src="./assets/logo.png" width="96" alt="mac-pilot logo" />

# mac-pilot

**Unified, Zero-Focus Browser + Native macOS Computer Use Engine for AI Coding Agents**

English · [简体中文](./README_ZH.md)

<p>
  <img src="https://img.shields.io/badge/macOS-14%2B%20Apple%20Silicon-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS 14+" />
  <img src="https://img.shields.io/badge/Swift-6.0-F05138?style=flat-square&logo=swift&logoColor=white" alt="Swift 6" />
  <img src="https://img.shields.io/badge/Runtime-Bun-FBF0DF?style=flat-square&logo=bun&logoColor=000000" alt="Bun" />
  <img src="https://img.shields.io/badge/Chrome-MV3%20CDP-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome MV3" />
  <img src="https://img.shields.io/badge/Protocol-MCP%20%2B%20CLI-7C3AED?style=flat-square" alt="MCP + CLI" />
  <img src="https://img.shields.io/badge/Agents-20%20Supported-16A34A?style=flat-square" alt="20 Agents" />
  <img src="https://img.shields.io/github/actions/workflow/status/quietkeel/mac-pilot/ci.yml?style=flat-square&label=CI" alt="CI" />
  <img src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" alt="MIT" />
</p>

<p>
  <a href="#why-mac-pilot">Highlights</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#agent-compatibility-matrix-20-clients--all-17-rudder-built-in-agents">20-Agent Matrix</a> ·
  <a href="#privacy-shield--human-takeover">Security &amp; Privacy</a> ·
  <a href="#cli--mcp-reference">CLI &amp; MCP</a>
</p>

<img src="./assets/hero-banner.png" width="100%" alt="mac-pilot Hero Banner — Liquid Glass Browser & Native macOS Automation" />

</div>

---

## Why mac-pilot?

Most AI computer-use tools force a painful trade-off: **either** they launch an isolated headless browser without your logins, **or** they hijack your physical mouse cursor and steal window focus on every click.

**`mac-pilot v3.0`** unifies **Background Chrome CDP** and **Native macOS `AXUIElement` + `ScreenCaptureKit`** behind a single authenticated local daemon — giving any AI coding agent silent, token-efficient control while you keep using your Mac uninterrupted.

| Capability | `mac-pilot v3.0` | Playwright MCP | Claude in Chrome | Screenshot-only Tools |
| :--- | :---: | :---: | :---: | :---: |
| **Background Zero-Focus Execution** | ✅ Chrome + Native AX | ✅ Headless only | ✅ Chrome only | ❌ Steals mouse/focus |
| **Reuses Your Real Chrome Logins & Cookies** | ✅ Yes | ❌ Fresh profile | ✅ Yes | ✅ Manual |
| **Native macOS App Control (`AXUIElement`)** | ✅ `ref=dN` + `AXPress` | ❌ Browser only | ❌ Browser only | ⚠️ Blind coordinates |
| **Single-Window Capture (`ScreenCaptureKit`)** | ✅ Window-isolated JPEG | ❌ Viewport only | ❌ Tab only | ❌ Full desktop leak |
| **Privacy Shield & Human Takeover HUD** | ✅ Web + Desktop Pill | ❌ None | ⚠️ Basic | ❌ None |
| **20-Agent Installer (Conflict-Aware)** | ✅ MCP + `$PATH` CLI | ⚠️ Manual JSON | ❌ Claude only | ⚠️ Manual |
| **Cross-App 0-Token Macro Replay** | ✅ Chrome + Desktop | ❌ None | ❌ None | ❌ None |

---

## Core Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🌐 Background Chrome CDP Bridge</h3>
      <ul>
        <li><strong>Zero Focus Steal</strong>: Attaches CDP without <code>Page.bringToFront</code> and enables focus emulation so tabs work silently in the background.</li>
        <li><strong>Compact AX Tree + <code>ref=eN</code></strong>: Pierces open Shadow DOM, same-origin iframes, and OOPIFs (<code>Target.setAutoAttach</code>) with short semantic refs.</li>
        <li><strong><code>✦ AGY</code> Tab Group &amp; Virtual Cursor</strong>: Auto-groups agent-opened tabs in purple, badges favicons, and shows a warm-amber glowing cursor.</li>
        <li><strong>Full DevTools Inspection</strong>: <code>read_console</code>, <code>read_network</code>, <code>read_network_body</code>, <code>storage</code>, <code>emulate_viewport</code>, <code>handle_dialog</code>, and silent <code>upload_file</code>.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🖥️ Native macOS Swift 6 Engine</h3>
      <ul>
        <li><strong>Tier-1 AX Background Control</strong>: <code>list_windows</code> → <code>snapshot(app)</code> (<code>ref=d1..</code>) → <code>click_ref</code> (<code>AXPress</code>) &amp; <code>type_ref</code> (<code>AXValue</code>) without moving your cursor.</li>
        <li><strong>Single-Window <code>ScreenCaptureKit</code></strong>: Capture only the target app window (<code>--app</code> / <code>--window</code>) without exposing your desktop; excludes MacPilot's own HUD.</li>
        <li><strong>Safe Clipboard Typing</strong>: Preserves full multi-type pasteboards and marks pasted secrets with <code>TransientType</code> / <code>ConcealedType</code> so clipboard managers never log them.</li>
        <li><strong>Signed <code>MacPilot.app</code> Bundle</strong>: Native arm64/universal Swift 6 binary with dedicated AppKit RunLoop.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🧠 Semantic <code>act()</code> + Self-Healing Cache</h3>
      <ul>
        <li>Pass natural intent like <code>act(target="Sign in")</code> instead of brittle selectors.</li>
        <li>Scores AX roles, labels, and cache affinity, retrying once (350–400ms) for dynamic SPAs and native UIs.</li>
        <li>Self-heals automatically on UI shifts and caches resolved targets locally (500-entry LRU with atomic writes).</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>⚡ Cross-App 0-Token Macros</h3>
      <ul>
        <li>Record workflows spanning <strong>both Chrome and native macOS apps</strong> (<code>macro_start</code> → actions → <code>macro_stop</code>).</li>
        <li>Replay deterministically with <code>macro_replay</code> in one RPC call using <strong>0 LLM tokens</strong>.</li>
        <li>Works identically via MCP tools or <code>chrome-cli macro</code>.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Privacy Shield & Human Takeover

<div align="center">
  <img src="./assets/privacy-hud.png" width="100%" alt="mac-pilot Privacy Shield and Floating Human Takeover Pill" />
</div>

- **Password & Credit Card Masking**: Automatically Gaussian-blurs `input[type="password"]` and `autocomplete*="password"`/`cc-` fields across light DOM, open Shadow DOM, same-origin iframes, and OOPIFs during screenshots, and masks `.value` as `••••` in `get_dom` (cannot be disabled by prompt-injected RPC args when Privacy Shield is enabled).
- **Sensitive Domain & `file://` Blocklist**: Blocks `chrome://`, `devtools://`, `file://`, banking, and password manager domains out of the box (Privacy Shield can be toggled on/off in the extension popup).
- **One-Click Human Takeover (`⏸ Pause`)**: Floating pill HUD on both Chrome pages and macOS desktop lets you pause automation at any time (e.g., 2FA or checkout). While paused, `eval_js`, `storage`, `navigate`, clicks, and typing are all centrally blocked until you click `▶ Resume`.
- **Localhost Defense-in-Depth**: `127.0.0.1:19222` only; `POST /rpc` requires a 256-bit Bearer token (`mode 0600`), and `WS /ext` enforces TOFU Chrome extension origin pinning (`allowed-extensions.json`) to prevent CSWSH and local extension hijacking.

---

## Architecture

```mermaid
flowchart LR
  subgraph Agents["20 AI Coding Agents"]
    A1["MCP Clients<br/>(AGY · Cursor · Windsurf · OpenCode · Gemini · Copilot)"]
    A2["$PATH CLI & Native Agents<br/>(Claude Code · Codex · CodeBuddy · DeepSeek · MiMo · ZCode)"]
  end

  subgraph Core["mac-pilot Local Hub (127.0.0.1:19222)"]
    D["Bun Daemon<br/>Bearer Auth · Origin Pinning · Semantic act() · Cache & Macros"]
  end

  subgraph Drivers["Zero-Focus Execution Drivers"]
    C["Chrome MV3 Extension<br/>Background CDP · OOPIF · Privacy Shield · ✦ AGY Tab Group"]
    M["MacPilot.app (Swift 6)<br/>AXUIElement · ScreenCaptureKit · AppKit OverlayHUD"]
  end

  A1 -- "stdio JSON-RPC 2.0<br/>(InitializeResult.instructions)" --> D
  A2 -- "chrome-cli / computer-cli<br/>(Bearer HTTP)" --> D
  D -- "WS /ext (Pinned Origin)" --> C
  D -- "NDJSON --stdio" --> M
```

---

## Quick Start

### 1. Build the Native Swift 6 Engine & Install

```bash
git clone https://github.com/quietkeel/mac-pilot.git
cd mac-pilot

bun run build:app        # compiles Swift 6 engine & bundles signed dist/MacPilot.app
bun run init             # auto-detects installed agents (use --dry-run to preview)
bun run doctor           # verifies token, MacPilot.app, daemon, PATH CLIs, and extension
```

### 2. Load the Chrome MV3 Extension

1. Run `bun run pack:extension` (or load the unpacked directory directly).
2. Open `chrome://extensions` → enable **Developer mode** → click **Load unpacked** → select `packages/chrome-extension`.
3. Grant **Accessibility** and **Screen Recording** permissions to `MacPilot.app` when macOS prompts.

### 3. Verify with `mac-pilot doctor`

```text
  ✓ Auth Token: ~/.config/mac-pilot/token (mode 600)
  ✓ MacPilot.app Bundle: ./dist/MacPilot.app
  ✓ Swift Desktop Binary: ./dist/MacPilot.app/Contents/MacOS/mac-pilot-desktop
  ✓ Daemon: pid=60538 port=19222 version=3.0.0
  ✓ Chrome Extension: Connected via WS /ext
  ✓ PATH:mac-pilot / chrome-cli / computer-cli / mac-pilot-mcp
  ✓ AGY MCP Config: chrome=true computer=true
```

---

## Agent Compatibility Matrix (20 Clients / All 17 Rudder Built-in Agents)

| Client | Command | Format / Mode | Config Path |
| :--- | :--- | :--- | :--- |
| **Auto-detect (Recommended)** | `mac-pilot init` | Smart (MCP + CLI, avoids native conflicts) | Auto-detected |
| **Antigravity (AGY)** | `mac-pilot init --client agy` | JSON `mcpServers` + CLI + `mac-pilot.md` | `~/.gemini/config/mcp_config.json` |
| **Gemini CLI** | `mac-pilot init --client gemini` | JSON `mcpServers` + CLI | `~/.gemini/settings.json` |
| **Qwen Code** | `mac-pilot init --client qwen` | JSON `mcpServers` + CLI | `~/.qwen/settings.json` |
| **GitHub Copilot CLI** | `mac-pilot init --client copilot` | JSON `mcpServers` (`tools: ["*"]`) + CLI | `~/.copilot/mcp-config.json` |
| **Pi** | `mac-pilot init --client pi` | JSON `mcpServers` (`exposure: "direct"`) + CLI | `~/.pi/agent/mcp.json` |
| **OpenCode** | `mac-pilot init --client opencode` | JSON `mcp` (`type: "local"`) + CLI | `~/.config/opencode/opencode.json` |
| **Cursor** | `mac-pilot init --client cursor` | JSON `mcpServers` + CLI | `~/.cursor/mcp.json` |
| **Claude Desktop** | `mac-pilot init --client claude-desktop` | JSON `mcpServers` + CLI | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| **Windsurf** | `mac-pilot init --client windsurf` | JSON `mcpServers` + CLI | `~/.codeium/windsurf/mcp_config.json` |
| **Grok CLI** | `mac-pilot init --client grok` | TOML `[mcp_servers.*]` + CLI | `~/.grok/config.toml` |
| **Kimi Code** | `mac-pilot init --client kimi` | TOML `[mcp_servers.*]` + CLI | `~/.kimi-code/config.toml` |
| **Goose** | `mac-pilot init --client goose` | YAML `extensions:` + CLI | `~/.config/goose/config.yaml` |
| **MiniMax Code** | `mac-pilot init --client minimax-code` | YAML `mcpServers:` + CLI | `~/.minimax/config.yaml` |
| **Claude Code** | `mac-pilot init --client claude --force` | CLI by default; `--force` adds MCP | `~/.claude.json` |
| **Codex** | `mac-pilot init --client codex --force` | CLI by default; `--force` adds MCP | `~/.codex/config.toml` |
| **CodeBuddy / DeepSeek / MiMo / ZCode** | Out-of-the-box | `$PATH` CLI (`chrome-cli`, `computer-cli`) + `SKILL.md` | No extra MCP config needed |

## Conflict Avoidance

> [!TIP]
> **Smart Multi-Agent Coexistence**
> - Agents **without** a built-in computer-use plugin (AGY, Cursor, Windsurf, OpenCode, Gemini, Qwen, Copilot, Pi, Grok, Kimi, Goose, MiniMax) receive full **MCP + `$PATH` CLI** registration automatically.
> - Agents **with** a native plugin (**Claude Code**, **Codex**) are **skipped for MCP by default** during `mac-pilot init` so you never get duplicate tool schemas or `chrome.debugger` tab collisions — they can still invoke `chrome-cli` and `computer-cli` via shell anytime. Pass `--client claude --force` or `--client codex --force` only if you want `mac-pilot` MCP there too.

---

## Universal MCP Config

For any other MCP-compatible client:

```json
{
  "mcpServers": {
    "mac-pilot": {
      "command": "mac-pilot-mcp"
    }
  }
}
```

## Agent Skill (`SKILL.md`)

Install [skills/mac-pilot/SKILL.md](./skills/mac-pilot/SKILL.md) into any agent that supports the `SKILL.md` standard for automatic routing between `chrome-cli` and `computer-cli`.

---

## CLI & MCP Reference

<details>
<summary><strong>⚡ <code>chrome-cli</code> &amp; <code>computer-cli</code> Quick Cheatsheet</strong></summary>

```bash
# Chrome (Background CDP, zero focus steal)
chrome-cli open "https://github.com"            # opens in purple ✦ AGY tab group
chrome-cli act <tabId> "Sign in" click          # semantic AX match + self-healing cache
chrome-cli snap <tabId>                         # compact AX tree with ref=eN (pierces Shadow/OOPIF)
chrome-cli click <tabId> e5                     # click ref=e5, selector, or x,y
chrome-cli type --clear <tabId> e3 "hello"      # type into input
chrome-cli shot <tabId> /tmp/page.jpg           # JPEG screenshot (passwords auto-blurred)
chrome-cli console <tabId>                      # read console logs
chrome-cli network <tabId>                      # read network requests
chrome-cli macro start my-flow && ... && chrome-cli macro stop
chrome-cli close-group                          # clean up all ✦ AGY tabs

# macOS Desktop (Swift 6 AXUIElement + ScreenCaptureKit)
computer-cli windows                            # list visible windows (with windowId)
computer-cli snap "Finder"                      # AXUIElement tree with ref=dN
computer-cli act "Finder" "Downloads" click     # background AXPress
computer-cli shot /tmp/win.jpg --app "Finder"   # single-window ScreenCaptureKit capture
computer-cli type "你好世界"                     # transient/concealed clipboard paste
```

</details>

<details>
<summary><strong>🧪 Development &amp; Testing</strong></summary>

```bash
bun test   # runs 7 isolated suites (core, daemon/MCP, Swift 6 engine, extension security, i18n, v2/v3 features, 20-client installer)
```

</details>
