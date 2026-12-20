import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getHealth } from "../core/client.ts";
import { APP_BUNDLE_PATH, DEFAULT_PORT, DESKTOP_BIN, EXTENSION_DIR, PROJECT_ROOT } from "../core/protocol.ts";
import { getOrCreateToken, TOKEN_PATH } from "../core/token.ts";

const HOME = homedir();
const LOCAL_BIN = join(HOME, ".local", "bin");
const USER_BIN = join(HOME, "bin");
const CLI_ENTRY = `${PROJECT_ROOT}/packages/cli/index.ts`;
const MCP_ENTRY = `${PROJECT_ROOT}/packages/mcp/index.ts`;
const BUN_BIN = "/Users/zysuccess/.bun/bin/bun";

export interface InitOptions {
  client?: string;
  force?: boolean;
  dryRun?: boolean;
}

export type ConfigFormat =
  | "json-mcpServers"
  | "json-copilot"
  | "json-pi"
  | "json-opencode"
  | "toml"
  | "goose-yaml"
  | "minimax-yaml";

export interface ClientSpec {
  id: string;
  configPath: string;
  format: ConfigFormat;
  hasNativeComputerUse: (raw: string) => boolean;
  nativeHint?: string;
}

export const CLI_COMPATIBLE_AGENTS = [
  "codebuddy",
  "deepseek-harness",
  "mimo-code",
  "zcode",
] as const;

export const CLIENT_SPECS: ClientSpec[] = [
  {
    id: "agy",
    configPath: join(HOME, ".gemini", "config", "mcp_config.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => false,
  },
  {
    id: "gemini",
    configPath: join(HOME, ".gemini", "settings.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => false,
  },
  {
    id: "cursor",
    configPath: join(HOME, ".cursor", "mcp.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => false,
  },
  {
    id: "claude-desktop",
    configPath: join(HOME, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => false,
  },
  {
    id: "windsurf",
    configPath: join(HOME, ".codeium", "windsurf", "mcp_config.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => false,
  },
  {
    id: "qwen",
    configPath: join(HOME, ".qwen", "settings.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => false,
  },
  {
    id: "copilot",
    configPath: join(HOME, ".copilot", "mcp-config.json"),
    format: "json-copilot",
    hasNativeComputerUse: () => false,
  },
  {
    id: "pi",
    configPath: join(HOME, ".pi", "agent", "mcp.json"),
    format: "json-pi",
    hasNativeComputerUse: () => false,
  },
  {
    id: "opencode",
    configPath: join(HOME, ".config", "opencode", "opencode.json"),
    format: "json-opencode",
    hasNativeComputerUse: () => false,
  },
  {
    id: "grok",
    configPath: join(HOME, ".grok", "config.toml"),
    format: "toml",
    hasNativeComputerUse: () => false,
  },
  {
    id: "kimi",
    configPath: join(HOME, ".kimi-code", "config.toml"),
    format: "toml",
    hasNativeComputerUse: () => false,
  },
  {
    id: "goose",
    configPath: join(HOME, ".config", "goose", "config.yaml"),
    format: "goose-yaml",
    hasNativeComputerUse: () => false,
  },
  {
    id: "minimax-code",
    configPath: join(HOME, ".minimax", "config.yaml"),
    format: "minimax-yaml",
    hasNativeComputerUse: () => false,
  },
  {
    id: "claude",
    configPath: join(HOME, ".claude.json"),
    format: "json-mcpServers",
    hasNativeComputerUse: () => true,
    nativeHint:
      "Claude Code has built-in native Computer Use / Chrome. Use `chrome-cli` & `computer-cli` via shell, or pass `--client claude --force` to also register MCP.",
  },
  {
    id: "codex",
    configPath: join(HOME, ".codex", "config.toml"),
    format: "toml",
    hasNativeComputerUse: (raw) => raw.includes("openai-bundled") || raw.includes("computer-use"),
    nativeHint:
      "Codex has bundled `chrome@openai-bundled` & `computer-use@openai-bundled`. Use `chrome-cli` & `computer-cli` via shell, or pass `--client codex --force` to also register MCP.",
  },
];

function writeCliWrapper(path: string, prefixArgs: string[] = []) {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink() || st.isFile()) unlinkSync(path);
  } catch {}
  const prefix = prefixArgs.length ? prefixArgs.join(" ") + " " : "";
  const script = `#!/usr/bin/env bash\nexec "${BUN_BIN}" run "${CLI_ENTRY}" ${prefix}"$@"\n`;
  writeFileSync(path, script, { mode: 0o755 });
  chmodSync(path, 0o755);
}

function writeMcpWrapper(path: string, args: string[]) {
  const script = `#!/usr/bin/env bash\nexec "${BUN_BIN}" run "${MCP_ENTRY}" ${args.join(" ")} "$@"\n`;
  writeFileSync(path, script, { mode: 0o755 });
  chmodSync(path, 0o755);
}

function backupIfExists(filePath: string) {
  if (!existsSync(filePath)) return;
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  copyFileSync(filePath, `${filePath}.bak-${ts}`);
}

function updateJsonMcpConfig(filePath: string, entries: Record<string, unknown>, rootKey = "mcpServers", backup = true) {
  if (!existsSync(filePath)) return false;
  if (backup) backupIfExists(filePath);
  const data = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, any>;
  data[rootKey] = data[rootKey] || {};
  for (const [k, v] of Object.entries(entries)) {
    data[rootKey][k] = v;
  }
  writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n");
  return true;
}

function updateTomlMcpConfig(filePath: string, userBin: string, backup = true) {
  if (!existsSync(filePath)) return false;
  const raw = readFileSync(filePath, "utf8");
  if (raw.includes("[mcp_servers.mac-pilot-chrome]")) return true;
  if (backup) backupIfExists(filePath);
  const block = [
    "",
    "[mcp_servers.mac-pilot-chrome]",
    `command = "${userBin}/chrome-mcp"`,
    "",
    "[mcp_servers.mac-pilot-computer]",
    `command = "${userBin}/computer-mcp"`,
    "",
  ].join("\n");
  writeFileSync(filePath, raw.replace(/\s*$/, "") + "\n" + block);
  return true;
}

function updateGooseYaml(filePath: string, userBin: string, backup = true) {
  if (!existsSync(filePath)) return false;
  const raw = readFileSync(filePath, "utf8");
  if (raw.includes("mac-pilot-chrome:")) return true;
  if (backup) backupIfExists(filePath);

  const entryBlock = [
    "  mac-pilot-chrome:",
    "    enabled: true",
    "    type: stdio",
    "    name: mac-pilot-chrome",
    `    cmd: ${userBin}/chrome-mcp`,
    "    args: []",
    "  mac-pilot-computer:",
    "    enabled: true",
    "    type: stdio",
    "    name: mac-pilot-computer",
    `    cmd: ${userBin}/computer-mcp`,
    "    args: []",
  ].join("\n");

  if (/^extensions:\s*$/m.test(raw)) {
    const updated = raw.replace(/^extensions:\s*$/m, `extensions:\n${entryBlock}`);
    writeFileSync(filePath, updated.replace(/\s*$/, "") + "\n");
  } else {
    writeFileSync(filePath, raw.replace(/\s*$/, "") + `\nextensions:\n${entryBlock}\n`);
  }
  return true;
}

function updateMinimaxYaml(filePath: string, userBin: string, backup = true) {
  if (!existsSync(filePath)) return false;
  const raw = readFileSync(filePath, "utf8");
  if (raw.includes("mac-pilot-chrome:")) return true;
  if (backup) backupIfExists(filePath);

  const entryBlock = [
    "  mac-pilot-chrome:",
    `    command: ${userBin}/chrome-mcp`,
    "    args: []",
    "  mac-pilot-computer:",
    `    command: ${userBin}/computer-mcp`,
    "    args: []",
  ].join("\n");

  if (/^mcpServers:\s*$/m.test(raw)) {
    const updated = raw.replace(/^mcpServers:\s*$/m, `mcpServers:\n${entryBlock}`);
    writeFileSync(filePath, updated.replace(/\s*$/, "") + "\n");
  } else {
    writeFileSync(filePath, raw.replace(/\s*$/, "") + `\nmcpServers:\n${entryBlock}\n`);
  }
  return true;
}

export function applyClientConfig(spec: Pick<ClientSpec, "id" | "format">, filePath: string, userBin = USER_BIN, backup = true): boolean {
  const chromeCmd = join(userBin, "chrome-mcp");
  const compCmd = join(userBin, "computer-mcp");

  if (spec.id === "agy") {
    return updateJsonMcpConfig(
      filePath,
      {
        chrome: { command: chromeCmd, disabled: false },
        computer: { command: compCmd, disabled: false },
      },
      "mcpServers",
      backup
    );
  }

  switch (spec.format) {
    case "json-mcpServers": {
      const entries =
        spec.id === "claude"
          ? {
              "mac-pilot-chrome": { type: "stdio", command: chromeCmd, args: [], env: {} },
              "mac-pilot-computer": { type: "stdio", command: compCmd, args: [], env: {} },
            }
          : {
              "mac-pilot-chrome": { command: chromeCmd, args: [] },
              "mac-pilot-computer": { command: compCmd, args: [] },
            };
      return updateJsonMcpConfig(filePath, entries, "mcpServers", backup);
    }
    case "json-copilot":
      return updateJsonMcpConfig(
        filePath,
        {
          "mac-pilot-chrome": { type: "stdio", command: chromeCmd, args: [], tools: ["*"] },
          "mac-pilot-computer": { type: "stdio", command: compCmd, args: [], tools: ["*"] },
        },
        "mcpServers",
        backup
      );
    case "json-pi":
      return updateJsonMcpConfig(
        filePath,
        {
          "mac-pilot-chrome": { command: chromeCmd, args: [], exposure: "direct" },
          "mac-pilot-computer": { command: compCmd, args: [], exposure: "direct" },
        },
        "mcpServers",
        backup
      );
    case "json-opencode":
      return updateJsonMcpConfig(
        filePath,
        {
          "mac-pilot-chrome": { type: "local", command: [chromeCmd] },
          "mac-pilot-computer": { type: "local", command: [compCmd] },
        },
        "mcp",
        backup
      );
    case "toml":
      return updateTomlMcpConfig(filePath, userBin, backup);
    case "goose-yaml":
      return updateGooseYaml(filePath, userBin, backup);
    case "minimax-yaml":
      return updateMinimaxYaml(filePath, userBin, backup);
  }
}

function updateAgyRoutingRule() {
  const rulesDir = join(HOME, ".gemini", "config", "rules");
  if (!existsSync(rulesDir)) return false;
  const rulePath = join(rulesDir, "tool-routing.md");
  const content = `---
description: Global tool routing for mac-pilot (Chrome & macOS desktop), mobile/iOS, Xcode, symbol navigation, and native debugging.
---

# 全局工具路由（AGY）

## 极速路由铁律（防空想 / 防翻 JSON）
- \`chrome-cli\`（网页）与 \`computer-cli\`（桌面）均已在 \`$PATH\`（\`~/.local/bin/\`）中，**通过 \`run_command\` 永远立即可用**；不要纠结 MCP 列表是否暴露工具、**禁止 \`ls\` 或读取 \`~/.gemini/antigravity-cli/mcp/*.json\`**。
- 浏览器操作、网页查看或桌面 UI 点击属于轻量直接任务：
  - **在 Orchestrator / Plan Mode 下**：禁止长时间思考，1 句话直接 \`ExitPlanMode\` 交接执行（只读查看网页/标签时也可直接 \`run_command\` 跑 \`chrome-cli\`）。
- 涉及删除文件、支付、对外发布、修改系统设置或敏感账号操作，执行前必须先向机主确认。

## 1. 网页操作与浏览器调试（\`chrome-cli\` / \`chrome\` MCP — mac-pilot）
- 通过本地 \`AGY Chrome Bridge\` 扩展操作真实 Chrome：复用主 Chrome 登录态与 Cookie、**后台静默执行不抢鼠标和窗口焦点**、自动归入紫色 \`✦ AGY\` 标签组并显示虚拟光标。
- **优先语义定位与读树**：
  - \`chrome-cli open <url>\` → 后台打开并归入 \`✦ AGY\` 组，返回 \`tabId\`
  - \`chrome-cli act <tabId> "<目标文本>" [click|type <文本>]\` → 语义匹配 AX 树自动点击/输入
  - \`chrome-cli snap [tabId]\` → 拿紧凑 Accessibility 树与 \`ref=eN\`（穿透 Shadow DOM & iframe）
  - \`chrome-cli click <tabId> <ref|selector|x,y>\` / \`chrome-cli type <tabId> <ref|selector> <text>\` / \`chrome-cli key <tabId> <combo>\`
  - \`chrome-cli shot [tabId]\` / \`chrome-cli console [tabId]\` / \`chrome-cli network [tabId]\` / \`chrome-cli dialog <tabId> [accept|dismiss]\` / \`chrome-cli upload <tabId> <ref|selector> <file>\` / \`chrome-cli close-group\`

## 2. macOS 桌面 App 操控（\`computer-cli\` / \`computer\` MCP — MacPilot.app）
- 仅用于非浏览器原生 macOS App（网页一律走 \`chrome-cli\` / \`chrome\`）。
- **后台零打扰优先**：先用 \`computer-cli windows [app]\` / \`computer-cli snap <App>\` / \`computer-cli act <App> "<目标>"\` 走 AXUIElement 后台操作，或 \`computer-cli shot /tmp/win.jpg --app <App>\` 单窗口截屏；遇到自绘控件再用 \`click <x,y>\` / \`type\` / \`key\` / \`pos\`。

## 3. 手机真机 / iOS 模拟器 / Xcode
- **USB 真机（iPhone / Android）**：使用已启用的 \`mobile-mcp\` 插件（先 \`mobile_list_available_devices\`，先读无障碍树再按需截图；任务结束时注意释放 on-device runner 避免残留 Automation 横幅）。
- **iOS 模拟器构建 / 运行 / UI 测试**：使用 \`xcodebuildmcp\` MCP。
- **Xcode IDE 工程联调**：使用 \`xcode\`（\`xcrun mcpbridge\`）MCP。

## 4. 代码符号导航与底层调试
- **代码符号跳转 / 引用查询 / 结构化编辑**：优先使用 \`serena\` MCP（已配 \`--context=antigravity\`）；若仓库存在 \`graphify-out/graph.json\`，可配合 \`graphify query\` 查调用图。
- **原生二进制 / Swift / C++ 调试**：使用 \`lldb\` MCP；IDA 逆向分析继续使用已启用的 \`ida-pro-mcp\` 插件。
`;
  writeFileSync(rulePath, content);
  return true;
}

export async function runInit(optsOrClient: InitOptions | string = {}) {
  const opts: InitOptions = typeof optsOrClient === "string" ? { client: optsOrClient } : optsOrClient;
  const clientExpr = (opts.client || "auto").trim().toLowerCase();
  const force = Boolean(opts.force);
  const dryRun = Boolean(opts.dryRun);

  if (!dryRun) {
    getOrCreateToken();
    mkdirSync(LOCAL_BIN, { recursive: true });
    mkdirSync(USER_BIN, { recursive: true });
    chmodSync(CLI_ENTRY, 0o755);
    chmodSync(MCP_ENTRY, 0o755);

    writeCliWrapper(join(LOCAL_BIN, "mac-pilot"));
    writeCliWrapper(join(LOCAL_BIN, "chrome-cli"), ["chrome"]);
    writeCliWrapper(join(LOCAL_BIN, "computer-cli"), ["desktop"]);

    writeMcpWrapper(join(USER_BIN, "chrome-mcp"), ["--mode=chrome"]);
    writeMcpWrapper(join(USER_BIN, "computer-mcp"), ["--mode=computer"]);
  }

  const requestedIds =
    clientExpr === "auto" || clientExpr === "all"
      ? CLIENT_SPECS.map((s) => s.id)
      : clientExpr.split(",").map((s) => s.trim()).filter(Boolean);

  const detectedClients: string[] = [];
  const updatedConfigs: string[] = [];
  const skippedDueToNative: Array<{ client: string; reason: string }> = [];

  for (const spec of CLIENT_SPECS) {
    if (!requestedIds.includes(spec.id)) continue;
    if (!existsSync(spec.configPath)) continue;
    detectedClients.push(spec.id);

    const raw = readFileSync(spec.configPath, "utf8");
    const isNative = spec.hasNativeComputerUse(raw);
    if (isNative && !force && clientExpr !== "all") {
      skippedDueToNative.push({
        client: spec.id,
        reason: spec.nativeHint || "Native plugin detected; skipped MCP to avoid conflict.",
      });
      continue;
    }

    if (dryRun) {
      updatedConfigs.push(`${spec.id}:${spec.configPath} (would update)`);
      continue;
    }

    if (applyClientConfig(spec, spec.configPath, USER_BIN, true)) {
      updatedConfigs.push(`${spec.id}:${spec.configPath}`);
    }
    if (spec.id === "agy" && updateAgyRoutingRule()) {
      updatedConfigs.push("agy:tool-routing.md");
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        dryRun,
        mode: clientExpr,
        tokenPath: TOKEN_PATH,
        cliLinks: [
          join(LOCAL_BIN, "mac-pilot"),
          join(LOCAL_BIN, "chrome-cli"),
          join(LOCAL_BIN, "computer-cli"),
        ],
        mcpWrappers: [join(USER_BIN, "chrome-mcp"), join(USER_BIN, "computer-mcp")],
        detectedClients,
        cliReadyAgents: CLI_COMPATIBLE_AGENTS,
        updatedConfigs,
        skippedDueToNative,
        extensionDir: EXTENSION_DIR,
      },
      null,
      2
    )
  );
}

export async function runDoctor() {
  const checks: Array<{ name: string; status: "ok" | "warn" | "fail"; detail: string }> = [];

  if (existsSync(TOKEN_PATH)) {
    const mode = (statSync(TOKEN_PATH).mode & 0o777).toString(8);
    checks.push({
      name: "Auth Token",
      status: mode === "600" ? "ok" : "warn",
      detail: `${TOKEN_PATH} (mode ${mode})`,
    });
  } else {
    checks.push({ name: "Auth Token", status: "fail", detail: "Missing token; run mac-pilot init" });
  }

  checks.push({
    name: "MacPilot.app Bundle",
    status: existsSync(APP_BUNDLE_PATH) ? "ok" : "warn",
    detail: existsSync(APP_BUNDLE_PATH) ? APP_BUNDLE_PATH : "Not bundled; run bun run build:app",
  });

  checks.push({
    name: "Swift Desktop Binary",
    status: existsSync(DESKTOP_BIN) ? "ok" : "fail",
    detail: existsSync(DESKTOP_BIN) ? DESKTOP_BIN : "Not built; run bun run build:desktop",
  });

  const health = await getHealth(DEFAULT_PORT);
  if (health?.ok) {
    checks.push({
      name: "Daemon",
      status: "ok",
      detail: `pid=${health.pid} port=${health.port} version=${health.version}`,
    });
    checks.push({
      name: "Chrome Extension",
      status: health.extensionConnected ? "ok" : "warn",
      detail: health.extensionConnected
        ? "Connected via WS /ext"
        : `Not connected (load ${EXTENSION_DIR} in chrome://extensions)`,
    });
  } else {
    checks.push({ name: "Daemon", status: "warn", detail: `Not running on port ${DEFAULT_PORT}` });
    checks.push({ name: "Chrome Extension", status: "warn", detail: "Daemon offline" });
  }

  for (const binName of ["mac-pilot", "chrome-cli", "computer-cli"]) {
    const p = join(LOCAL_BIN, binName);
    checks.push({
      name: `PATH:${binName}`,
      status: existsSync(p) ? "ok" : "fail",
      detail: existsSync(p) ? p : "Missing symlink",
    });
  }

  const agyCfg = join(HOME, ".gemini", "config", "mcp_config.json");
  if (existsSync(agyCfg)) {
    const data = JSON.parse(readFileSync(agyCfg, "utf8")) as { mcpServers?: Record<string, any> };
    const hasChrome = Boolean(data.mcpServers?.chrome && !data.mcpServers.chrome.disabled);
    const hasComp = Boolean(data.mcpServers?.computer && !data.mcpServers.computer.disabled);
    const noPeekaboo = !data.mcpServers?.peekaboo;
    checks.push({
      name: "AGY MCP Config",
      status: hasChrome && hasComp && noPeekaboo ? "ok" : "warn",
      detail: `chrome=${hasChrome} computer=${hasComp} peekaboo_removed=${noPeekaboo}`,
    });
  }

  for (const c of checks) {
    const icon = c.status === "ok" ? "✓" : c.status === "warn" ? "!" : "✗";
    console.log(`  ${icon} ${c.name}: ${c.detail}`);
  }
  if (checks.some((c) => c.status === "fail")) process.exit(1);
}
