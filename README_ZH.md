<div align="center">

<img src="./assets/logo.png" width="96" alt="mac-pilot logo" />

# mac-pilot

**面向 AI Coding Agent 的统一零打扰「浏览器 + macOS 原生桌面」Computer Use 引擎**

[English](./README.md) · 简体中文

<p>
  <img src="https://img.shields.io/badge/macOS-14%2B%20Apple%20Silicon-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS 14+" />
  <img src="https://img.shields.io/badge/Swift-6.0-F05138?style=flat-square&logo=swift&logoColor=white" alt="Swift 6" />
  <img src="https://img.shields.io/badge/Runtime-Bun-FBF0DF?style=flat-square&logo=bun&logoColor=000000" alt="Bun" />
  <img src="https://img.shields.io/badge/Chrome-MV3%20CDP-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome MV3" />
  <img src="https://img.shields.io/badge/Protocol-MCP%20%2B%20CLI-7C3AED?style=flat-square" alt="MCP + CLI" />
  <img src="https://img.shields.io/badge/Agents-20%20Clients-16A34A?style=flat-square" alt="20 Agents" />
  <img src="https://img.shields.io/github/actions/workflow/status/quietkeel/mac-pilot/ci.yml?style=flat-square&label=CI" alt="CI" />
  <img src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" alt="MIT" />
</p>

<p>
  <a href="#为什么选择-mac-pilot">核心优势</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#agent-兼容矩阵支持-20-款客户端--全部-17-个-rudder-内置-agent">20 客户端矩阵</a> ·
  <a href="#隐私护盾与人工接管">隐私与安全</a> ·
  <a href="#cli-与-mcp-速查">CLI &amp; MCP</a>
</p>

<img src="./assets/hero-banner.png" width="100%" alt="mac-pilot Hero Banner — 液态玻璃浏览器与原生 macOS 自动化" />

</div>

---

## 为什么选择 mac-pilot？

传统 AI 桌面/浏览器操控工具往往让你陷入两难：**要么**只能开一个没有登录态的孤立无头浏览器，**要么**每次点击都抢占你的物理鼠标和窗口焦点，打断你手头正在做的工作。

**`mac-pilot v3.0`** 将 **后台 Chrome CDP** 与 **原生 macOS `AXUIElement` + `ScreenCaptureKit`** 统一在同一个本地认证 Daemon 之下——Agent 后台静默干活，你照常使用电脑，互不干扰。

| 核心能力 | `mac-pilot v3.0` | Playwright MCP | Claude in Chrome | 纯截图键鼠方案 |
| :--- | :---: | :---: | :---: | :---: |
| **后台零焦点抢占执行** | ✅ Chrome + 原生 AX | ✅ 仅无头浏览器 | ✅ 仅 Chrome | ❌ 抢鼠标与焦点 |
| **复用真实 Chrome 登录态与 Cookie** | ✅ 支持 | ❌ 空白隔离配置 | ✅ 支持 | ✅ 需手动切窗口 |
| **原生 macOS App 操控 (`AXUIElement`)** | ✅ `ref=dN` + `AXPress` | ❌ 仅浏览器 | ❌ 仅浏览器 | ⚠️ 盲点像素坐标 |
| **单窗口隔离截屏 (`ScreenCaptureKit`)** | ✅ 仅截目标窗口 | ❌ 仅视口 | ❌ 仅标签页 | ❌ 暴露整个桌面 |
| **隐私护盾与悬浮人工接管** | ✅ 网页 + 桌面悬浮胶囊 | ❌ 无 | ⚠️ 基础 | ❌ 无 |
| **20 款 Agent 一键安装（防冲突）** | ✅ MCP + `$PATH` CLI | ⚠️ 手写 JSON | ❌ 仅 Claude | ⚠️ 手动配置 |
| **跨应用 0-Token 宏录制回放** | ✅ Chrome + 桌面联动 | ❌ 无 | ❌ 无 | ❌ 无 |

---

## 核心特性

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🌐 Chrome 后台 CDP 桥接</h3>
      <ul>
        <li><strong>绝不抢焦点</strong>：Attach CDP 时不调用 <code>Page.bringToFront</code>，启用焦点模拟，网页后台静默执行。</li>
        <li><strong>紧凑 AX 树 + <code>ref=eN</code></strong>：原生穿透开放 Shadow DOM、同源 iframe 与跨进程 OOPIF（<code>Target.setAutoAttach</code>），大幅节省 Token。</li>
        <li><strong>紫色 <code>✦ AGY</code> 标签组 &amp; 虚拟光标</strong>：自动归组 Agent 打开的标签页，添加 Favicon 角标并展示暖琥珀色发光虚拟光标。</li>
        <li><strong>完整开发者调试</strong>：支持 <code>read_console</code>、<code>read_network</code>、<code>read_network_body</code>、<code>storage</code>、<code>emulate_viewport</code>、<code>handle_dialog</code> 与静默 <code>upload_file</code>。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🖥️ macOS 原生 Swift 6 引擎</h3>
      <ul>
        <li><strong>Tier-1 后台 AX 操控</strong>：<code>list_windows</code> → <code>snapshot(app)</code>（<code>ref=d1..</code>）→ <code>click_ref</code>（<code>AXPress</code>）与 <code>type_ref</code>（<code>AXValue</code>），不移动物理光标。</li>
        <li><strong><code>ScreenCaptureKit</code> 单窗口截屏</strong>：通过 <code>--app</code> / <code>--window</code> 仅截取目标窗口，不泄露桌面隐私，并自动排除自身悬浮 HUD。</li>
        <li><strong>无痕剪贴板输入</strong>：完整保留多类型剪贴板（图片/富文本），输入内容标记 <code>TransientType</code> / <code>ConcealedType</code>，不污染剪贴板历史工具。</li>
        <li><strong>独立签名 <code>MacPilot.app</code></strong>：arm64 原生 Swift 6 二进制与独立 AppKit RunLoop。</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🧠 语义 <code>act()</code> + 自愈本地缓存</h3>
      <ul>
        <li>直接传自然语言意图 <code>act(target="登录")</code>，告别脆弱 CSS 选择器。</li>
        <li>综合 AX 角色、文本匹配度与历史亲和度打分，动态页面未就绪时自动 350–400ms 单次重试。</li>
        <li>UI 微调后自动自愈并更新本地缓存（500 条 LRU + 原子写入）。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>⚡ 跨应用 0-Token 宏回放</h3>
      <ul>
        <li>一条宏可串联 <strong>Chrome 网页 + macOS 原生桌面 App</strong> 动作（<code>macro_start</code> → 执行 → <code>macro_stop</code>）。</li>
        <li>通过 <code>macro_replay</code> 单次 RPC 确定性回放，<strong>消耗 0 LLM Token</strong>。</li>
        <li>MCP 工具与 <code>chrome-cli macro</code> 均可调用。</li>
      </ul>
    </td>
  </tr>
</table>

---

## 隐私护盾与人工接管

<div align="center">
  <img src="./assets/privacy-hud.png" width="100%" alt="mac-pilot 隐私护盾与悬浮人工接管胶囊" />
</div>

- **密码与敏感字段自动打码**：截图时自动对 `input[type="password"]` 及 `autocomplete*="password"` / `cc-` 字段施加高斯模糊（穿透 Light DOM、开放 Shadow DOM、同源 iframe 与 OOPIF）；`get_dom` 自动脱敏为 `••••`，且开启隐私护盾时禁止调用方传参关闭打码。
- **敏感域名与 `file://` 拦截**：内置拦截 `chrome://`、`devtools://`、`file://` 及银行/密码管理器域名（可在扩展弹窗中一键开关隐私护盾）。
- **一键「⏸ 暂停」人工接管**：网页与 macOS 桌面均提供悬浮胶囊按钮，遇到二次验证或支付时随时暂停；暂停期间从 `dispatch()` 入口统一拦截 `eval_js`、`storage`、`navigate` 与所有交互操作，点击 `▶ 继续` 后恢复。
- **本地纵深防御**：Daemon 严格监听 `127.0.0.1:19222`；`POST /rpc` 校验 256-bit Bearer Token（`0600` 权限）；`WS /ext` 实施 Chrome 扩展 Origin 首次信任固定（TOFU，`allowed-extensions.json`），防止 CSWSH 与恶意本地扩展劫持。

---

## 系统架构

```mermaid
flowchart LR
  subgraph Agents["20 款 AI Coding Agent"]
    A1["MCP 客户端<br/>(AGY · Cursor · Windsurf · OpenCode · Gemini · Copilot)"]
    A2["$PATH CLI 与原生插件 Agent<br/>(Claude Code · Codex · CodeBuddy · DeepSeek · MiMo · ZCode)"]
  end

  subgraph Core["mac-pilot 本地调度中心 (127.0.0.1:19222)"]
    D["Bun Daemon<br/>Bearer 认证 · Origin 固定 · 语义 act() · 缓存与宏"]
  end

  subgraph Drivers["零焦点执行引擎"]
    C["Chrome MV3 扩展<br/>后台 CDP · OOPIF · 隐私护盾 · ✦ AGY 标签组"]
    M["MacPilot.app (Swift 6)<br/>AXUIElement · ScreenCaptureKit · AppKit 悬浮 HUD"]
  end

  A1 -- "stdio JSON-RPC 2.0<br/>(InitializeResult.instructions)" --> D
  A2 -- "chrome-cli / computer-cli<br/>(Bearer HTTP)" --> D
  D -- "WS /ext (Origin 固定)" --> C
  D -- "NDJSON --stdio" --> M
```

---

## 快速开始

### 1. 编译原生 Swift 6 引擎并自动安装

```bash
git clone https://github.com/quietkeel/mac-pilot.git
cd mac-pilot

bun run build:app        # 编译 Swift 6 引擎并打包签名 dist/MacPilot.app
bun run init             # 自动探测本机已安装的 Agent（加 --dry-run 可预览）
bun run doctor           # 自检 Token、MacPilot.app、Daemon、PATH CLI 与扩展连接
```

### 2. 加载 Chrome MV3 扩展

1. 执行 `bun run pack:extension`（或直接加载源码目录）。
2. 在 Chrome 打开 `chrome://extensions` → 开启右上角**开发者模式** → **加载已解压的扩展程序** → 选择 `packages/chrome-extension`。
3. 首次运行桌面操控时，按系统提示为 `MacPilot.app` 授予**辅助功能**与**屏幕录制**权限。

### 3. `mac-pilot doctor` 体检输出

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

## Agent 兼容矩阵（支持 20 款客户端 / 全部 17 个 Rudder 内置 Agent）

| 客户端 | 初始化命令 | 配置格式 / 模式 | 配置文件路径 |
| :--- | :--- | :--- | :--- |
| **自动探测（推荐）** | `mac-pilot init` | 智能装配（MCP + CLI，自动避让原生冲突） | 自动探测 |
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
| **Claude Code** | `mac-pilot init --client claude --force` | 默认仅保留 CLI；加 `--force` 注入 MCP | `~/.claude.json` |
| **Codex** | `mac-pilot init --client codex --force` | 默认仅保留 CLI；加 `--force` 注入 MCP | `~/.codex/config.toml` |
| **CodeBuddy / DeepSeek / MiMo / ZCode** | 开箱即用 | `$PATH` CLI (`chrome-cli`, `computer-cli`) + `SKILL.md` | 无需额外 MCP 配置 |

## 冲突避让策略

> [!TIP]
> **多 Agent 共存防冲突**
> - **无内置 Computer Use 插件**的客户端（AGY、Cursor、Windsurf、OpenCode、Gemini、Qwen、Copilot、Pi、Grok、Kimi、Goose、MiniMax）会自动配置 **MCP + `$PATH` CLI**。
> - **自带原生插件**的客户端（**Claude Code**、**Codex**）在执行 `mac-pilot init` 时默认**跳过 MCP 注入**，避免工具重名或 `chrome.debugger` 抢占标签页；它们依然可随时通过 Shell 调用 `chrome-cli` / `computer-cli`。仅当需要替换原生插件时传 `--force`。

---

## 通用 MCP 配置

适用于任何其他支持 MCP 的客户端：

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

将 [skills/mac-pilot/SKILL.md](./skills/mac-pilot/SKILL.md) 安装到任意支持 `SKILL.md` 标准的 Agent 中，即可自动路由 `chrome-cli` 与 `computer-cli`。

---

## CLI 与 MCP 速查

<details>
<summary><strong>⚡ <code>chrome-cli</code> 与 <code>computer-cli</code> 常用命令</strong></summary>

```bash
# Chrome（后台 CDP，零焦点抢占）
chrome-cli open "https://github.com"            # 后台打开并归入紫色 ✦ AGY 标签组
chrome-cli act <tabId> "Sign in" click          # 语义匹配 AX 树并自愈缓存
chrome-cli snap <tabId>                         # 获取紧凑 AX 树与 ref=eN（穿透 Shadow/OOPIF）
chrome-cli click <tabId> e5                     # 点击 ref=e5、选择器或坐标
chrome-cli type --clear <tabId> e3 "hello"      # 清空并输入文本
chrome-cli shot <tabId> /tmp/page.jpg           # JPEG 截图（密码框自动打码）
chrome-cli console <tabId>                      # 读取控制台日志
chrome-cli network <tabId>                      # 读取网络请求
chrome-cli macro start my-flow && ... && chrome-cli macro stop
chrome-cli close-group                          # 一键关闭所有 ✦ AGY 标签页

# macOS 桌面（Swift 6 AXUIElement + ScreenCaptureKit）
computer-cli windows                            # 列出可见窗口（含 windowId）
computer-cli snap "Finder"                      # 获取原生 App AX 树（ref=dN）
computer-cli act "Finder" "Downloads" click     # 后台 AXPress 点击
computer-cli shot /tmp/win.jpg --app "Finder"   # ScreenCaptureKit 单窗口截屏
computer-cli type "你好世界"                     # 无痕剪贴板输入
```

</details>

<details>
<summary><strong>🧪 开发与测试</strong></summary>

```bash
bun test   # 运行 7 组隔离测试（核心/Daemon/MCP、Swift 6 引擎、扩展安全、i18n 本地化、v2/v3 特性、20 客户端安装器）
```

</details>
