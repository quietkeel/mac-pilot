# mac-pilot v3.0

Unified, zero-config **Browser + Native macOS** Computer Use engine for AI coding agents (Antigravity, Cursor, Claude Code, Codex, Windsurf, OpenCode).

## Why mac-pilot?
- **Unified Browser + Desktop**: Background Chrome CDP (reuses your real logins, never steals mouse/focus) + `MacPilot.app` (Swift 6 `AXUIElement` + `ScreenCaptureKit` single-window capture) in one daemon.
- **Tier-1 Background Native App Control**: `list_windows` → `snapshot(app)` (`ref=d1..`) → `act` / `click_ref` (`AXPress`) / `type_ref` (`AXValue`) without stealing your cursor or window focus.
- **Zero-Config `InitializeResult.instructions` + Dual Entry (MCP + CLI)**: Works seamlessly in Plan Mode and Lazy MCP clients via `$PATH` CLIs (`chrome-cli`, `computer-cli`).
- **Privacy Shield & Takeover HUD**: Auto-blurs password fields, blocks sensitive domains, and shows a floating `✦ AGY | ⏸ 暂停` takeover pill on both web pages and macOS desktop.
- **Self-Healing Action Cache & Cross-App 0-Token Macros**: One macro can chain Chrome + Native macOS App steps and replay with zero LLM tokens.

## Agent Compatibility Matrix (20 Clients / All 17 Rudder Built-in Agents)

| Client | Command | Format / Mode | Config Path |
| :--- | :--- | :--- | :--- |
| **Auto-detect (Recommended)** | `mac-pilot init` | Smart (MCP + CLI, avoids native conflicts) | Auto-detected |
| **Antigravity (AGY)** | `mac-pilot init --client agy` | JSON `mcpServers` + CLI + Rule | `~/.gemini/config/mcp_config.json` |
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

## Conflict Avoidance (Claude Code / Codex)
- Agents **without** a built-in computer-use plugin (AGY, Cursor, Windsurf, OpenCode) receive full **MCP + CLI** setup automatically.
- Agents **with** a native plugin (Claude Code, Codex) are **skipped for MCP by default** during `mac-pilot init` so you never get duplicate tools or `chrome.debugger` tab collisions — they can still call `chrome-cli` and `computer-cli` in `$PATH` anytime. Pass `--force` only if you want to replace their native plugin with `mac-pilot` MCP.

## Universal MCP Config (Any Other Agent)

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
Install [skills/mac-pilot/SKILL.md](./skills/mac-pilot/SKILL.md) into any Agent that supports the `SKILL.md` standard.

## Quick Start

```bash
bun run build:app        # compiles Swift 6 engine & bundles signed dist/MacPilot.app
bun run init             # auto-detects installed clients (use --dry-run to preview)
bun run doctor           # verifies token, MacPilot.app, daemon, and Chrome extension
bun run pack:extension   # builds dist/mac-pilot-extension-v2.3.0.zip
```
