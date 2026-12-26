import { spawnSync } from "node:child_process";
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
import { dirname, join } from "node:path";
import { getHealth } from "../core/client.ts";
import {
  APP_BUNDLE_PATH,
  DEFAULT_PORT,
  DESKTOP_BIN,
  EXTENSION_DIR,
  EXTENSION_ID,
  NATIVE_HOST_BIN,
  NATIVE_HOST_NAME,
  PROJECT_ROOT,
} from "../core/protocol.ts";
import { getOrCreateToken, getTokenPath } from "../core/token.ts";

const CLI_ENTRY = `${PROJECT_ROOT}/packages/cli/index.ts`;
const MCP_ENTRY = `${PROJECT_ROOT}/packages/mcp/index.ts`;
const BUN_BIN = process.env.BUN_BIN || process.execPath || "bun";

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

export function getClientSpecs(home = homedir()): ClientSpec[] {
  return [
    {
      id: "agy",
      configPath: join(home, ".gemini", "config", "mcp_config.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => false,
    },
    {
      id: "gemini",
      configPath: join(home, ".gemini", "settings.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => false,
    },
    {
      id: "cursor",
      configPath: join(home, ".cursor", "mcp.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => false,
    },
    {
      id: "claude-desktop",
      configPath: join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => false,
    },
    {
      id: "windsurf",
      configPath: join(home, ".codeium", "windsurf", "mcp_config.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => false,
    },
    {
      id: "qwen",
      configPath: join(home, ".qwen", "settings.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => false,
    },
    {
      id: "copilot",
      configPath: join(home, ".copilot", "mcp-config.json"),
      format: "json-copilot",
      hasNativeComputerUse: () => false,
    },
    {
      id: "pi",
      configPath: join(home, ".pi", "agent", "mcp.json"),
      format: "json-pi",
      hasNativeComputerUse: () => false,
    },
    {
      id: "opencode",
      configPath: join(home, ".config", "opencode", "opencode.json"),
      format: "json-opencode",
      hasNativeComputerUse: () => false,
    },
    {
      id: "grok",
      configPath: join(home, ".grok", "config.toml"),
      format: "toml",
      hasNativeComputerUse: () => false,
    },
    {
      id: "kimi",
      configPath: join(home, ".kimi-code", "config.toml"),
      format: "toml",
      hasNativeComputerUse: () => false,
    },
    {
      id: "goose",
      configPath: join(home, ".config", "goose", "config.yaml"),
      format: "goose-yaml",
      hasNativeComputerUse: () => false,
    },
    {
      id: "minimax-code",
      configPath: join(home, ".minimax", "config.yaml"),
      format: "minimax-yaml",
      hasNativeComputerUse: () => false,
    },
    {
      id: "claude",
      configPath: join(home, ".claude.json"),
      format: "json-mcpServers",
      hasNativeComputerUse: () => true,
      nativeHint:
        "Claude Code has built-in native Computer Use / Chrome. Use `chrome-cli` & `computer-cli` via shell, or pass `--client claude --force` to also register MCP.",
    },
    {
      id: "codex",
      configPath: join(home, ".codex", "config.toml"),
      format: "toml",
      hasNativeComputerUse: (raw) => raw.includes("openai-bundled") || raw.includes("computer-use"),
      nativeHint:
        "Codex has bundled `chrome@openai-bundled` & `computer-use@openai-bundled`. Use `chrome-cli` & `computer-cli` via shell, or pass `--client codex --force` to also register MCP.",
    },
  ];
}

export const CLIENT_SPECS: ClientSpec[] = getClientSpecs();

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
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink() || st.isFile()) unlinkSync(path);
  } catch {}
  const script = `#!/usr/bin/env bash\nexec "${BUN_BIN}" run "${MCP_ENTRY}" ${args.join(" ")} "$@"\n`;
  writeFileSync(path, script, { mode: 0o755 });
  chmodSync(path, 0o755);
}

function backupIfExists(filePath: string) {
  if (!existsSync(filePath)) return;
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  copyFileSync(filePath, `${filePath}.bak-${ts}`);
}

export function stripJsonc(raw: string): string {
  // First pass: strip comments while preserving string literals verbatim
  let noComments = "";
  let inStr = false;
  let escape = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      noComments += ch;
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      noComments += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < raw.length && raw[i] !== "\n") i++;
      noComments += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i++;
      i++;
      continue;
    }
    noComments += ch;
  }

  // Second pass: strip trailing commas outside string literals
  let out = "";
  inStr = false;
  escape = false;
  for (let i = 0; i < noComments.length; i++) {
    const ch = noComments[i];
    if (inStr) {
      out += ch;
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j])) j++;
      if (noComments[j] === "}" || noComments[j] === "]") {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function updateJsonMcpConfig(filePath: string, entries: Record<string, unknown>, rootKey = "mcpServers", backup = true) {
  if (!existsSync(filePath)) return false;
  if (backup) backupIfExists(filePath);
  const raw = readFileSync(filePath, "utf8").trim();
  const data = (raw ? JSON.parse(stripJsonc(raw)) : {}) as Record<string, any>;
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

  const gooseRe = /^extensions:\s*(\{\}|\[\]|null|~)?\s*(#.*)?$/m;
  if (gooseRe.test(raw)) {
    const updated = raw.replace(gooseRe, `extensions:\n${entryBlock}`);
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

  const mmRe = /^mcpServers:\s*(\{\}|\[\]|null|~)?\s*(#.*)?$/m;
  if (mmRe.test(raw)) {
    const updated = raw.replace(mmRe, `mcpServers:\n${entryBlock}`);
    writeFileSync(filePath, updated.replace(/\s*$/, "") + "\n");
  } else {
    writeFileSync(filePath, raw.replace(/\s*$/, "") + `\nmcpServers:\n${entryBlock}\n`);
  }
  return true;
}

export function applyClientConfig(
  spec: Pick<ClientSpec, "id" | "format">,
  filePath: string,
  userBin = join(homedir(), "bin"),
  backup = true
): boolean {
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

function updateAgyRoutingRule(home = homedir()) {
  const rulesDir = join(home, ".gemini", "config", "rules");
  if (!existsSync(rulesDir)) return false;
  const rulePath = join(rulesDir, "mac-pilot.md");
  const content = `---
description: Routing rules for mac-pilot (chrome-cli / computer-cli) in Antigravity.
---

# mac-pilot Tool Routing

- \`chrome-cli\` (browser) and \`computer-cli\` (macOS desktop) are installed in \`~/.local/bin/\`.
- Prefer \`chrome-cli\` for all web tasks (background CDP via real Chrome logins, zero focus steal, \`✦ AGY\` tab group).
  - \`chrome-cli open <url>\` -> \`chrome-cli act <tabId> "<target>" [click|type <text>]\` -> \`chrome-cli snap [tabId]\`
- Use \`computer-cli\` / \`computer\` MCP for native macOS apps (minimize LLM round-trips & image tokens):
  - Prefer \`list_windows\` -> \`snapshot(app)\` -> \`batch\` (\`click_ref\` + \`type_ref\` + \`key\`) with \`snapshot_after=true, screenshot_after=false\`, or \`act(app, target)\`.
  - Pass \`screenshot_after=false\` on coordinate actions when you don't need visual verification, and pass \`app=<App>\` for single-window screenshots instead of full-screen.
  - CLI: \`computer-cli windows [app]\` -> \`computer-cli snap <App>\` -> \`computer-cli act <App> "<target>"\`, or \`computer-cli shot /tmp/win.jpg --app <App>\`.
- Confirm with the user before destructive file deletions, payments, publishing, or sensitive account actions.
`;
  writeFileSync(rulePath, content);
  return true;
}

function getNativeMessagingManifestPath(home = homedir()): string {
  return join(
    home,
    "Library",
    "Application Support",
    "Google",
    "Chrome",
    "NativeMessagingHosts",
    `${NATIVE_HOST_NAME}.json`
  );
}

export function getInstalledNativeHostBin(home = homedir()): string {
  return join(home, ".local", "share", "mac-pilot", "native-host", "mac-pilot-native-host");
}

export function installNativeMessagingHost(home = homedir()): string[] {
  chmodSync(NATIVE_HOST_BIN, 0o755);

  // Install self-contained copies outside ~/Documents so macOS TCC never blocks Chrome's child process.
  const hostDir = join(home, ".local", "share", "mac-pilot", "native-host");
  const installedBin = getInstalledNativeHostBin(home);
  const bundledJs = join(hostDir, "host.js");
  const bundledServerJs = join(hostDir, "server.js");
  let hostPath = NATIVE_HOST_BIN;

  try {
    mkdirSync(hostDir, { recursive: true });
    const buildHost = spawnSync(
      BUN_BIN,
      ["build", join(PROJECT_ROOT, "packages", "native-host", "host.ts"), "--target=bun", "--outfile", bundledJs],
      { stdio: "ignore" }
    );
    const buildServer = spawnSync(
      BUN_BIN,
      ["build", join(PROJECT_ROOT, "packages", "daemon", "server.ts"), "--target=bun", "--outfile", bundledServerJs],
      { stdio: "ignore" }
    );
    if (buildHost.status === 0 && existsSync(bundledJs)) {
      const daemonEntry = buildServer.status === 0 && existsSync(bundledServerJs) ? bundledServerJs : "";
      const wrapper = `#!/usr/bin/env bash
set -euo pipefail
export MAC_PILOT_PROJECT_ROOT="${PROJECT_ROOT}"
${daemonEntry ? `export MAC_PILOT_DAEMON_ENTRY="${daemonEntry}"` : ""}
BUN_BIN="\${BUN_BIN:-$(command -v bun || true)}"
if [ -z "$BUN_BIN" ] && [ -x "$HOME/.bun/bin/bun" ]; then
  BUN_BIN="$HOME/.bun/bin/bun"
fi
if [ -z "$BUN_BIN" ] && [ -x "/opt/homebrew/bin/bun" ]; then
  BUN_BIN="/opt/homebrew/bin/bun"
fi
if [ -z "$BUN_BIN" ] && [ -x "/usr/local/bin/bun" ]; then
  BUN_BIN="/usr/local/bin/bun"
fi
if [ -z "$BUN_BIN" ] && [ -x "${BUN_BIN}" ]; then
  BUN_BIN="${BUN_BIN}"
fi
if [ -z "$BUN_BIN" ] || [ ! -x "$BUN_BIN" ]; then
  echo "mac-pilot-native-host: bun binary not found" >&2
  exit 1
fi
exec "$BUN_BIN" run "${bundledJs}" "$@"
`;
      writeFileSync(installedBin, wrapper, { mode: 0o755 });
      chmodSync(installedBin, 0o755);
      hostPath = installedBin;
    }
  } catch {}

  const manifest = {
    name: NATIVE_HOST_NAME,
    description: "MacPilot Chrome Native Messaging Host",
    path: hostPath,
    type: "stdio",
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
  };
  const body = JSON.stringify(manifest, null, 2) + "\n";

  const targets = [getNativeMessagingManifestPath(home)];
  for (const browserBase of [
    join(home, "Library", "Application Support", "Chromium"),
    join(home, "Library", "Application Support", "BraveSoftware", "Brave-Browser"),
    join(home, "Library", "Application Support", "Microsoft Edge"),
  ]) {
    if (existsSync(browserBase)) {
      targets.push(join(browserBase, "NativeMessagingHosts", `${NATIVE_HOST_NAME}.json`));
    }
  }

  for (const target of targets) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body, { mode: 0o644 });
  }

  // Ensure daemon's allowed-extensions.json includes the deterministic EXTENSION_ID
  const configDir = dirname(getTokenPath());
  const allowedPath = join(configDir, "allowed-extensions.json");
  const expectedOrigin = `chrome-extension://${EXTENSION_ID}`;
  if (home === homedir() && existsSync(configDir)) {
    writeFileSync(allowedPath, JSON.stringify([expectedOrigin], null, 2) + "\n", { mode: 0o600 });
  }
  return targets;
}

export async function runInit(optsOrClient: InitOptions | string = {}) {
  const home = homedir();
  const localBin = join(home, ".local", "bin");
  const userBin = join(home, "bin");
  const specs = getClientSpecs(home);

  const opts: InitOptions = typeof optsOrClient === "string" ? { client: optsOrClient } : optsOrClient;
  const clientExpr = (opts.client || "auto").trim().toLowerCase();
  const force = Boolean(opts.force);
  const dryRun = Boolean(opts.dryRun);

  const isAutoOrAll = clientExpr === "auto" || clientExpr === "all";
  const requestedIds = isAutoOrAll
    ? specs.map((s) => s.id)
    : clientExpr.split(",").map((s) => s.trim()).filter(Boolean);

  if (!isAutoOrAll) {
    const validIds = new Set(specs.map((s) => s.id));
    const unknown = requestedIds.filter((id) => !validIds.has(id));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown client(s): ${unknown.join(", ")}. Valid clients: ${specs.map((s) => s.id).join(", ")}`
      );
    }
  }

  let nativeMessagingHosts: string[] = [];
  if (!dryRun) {
    getOrCreateToken();
    mkdirSync(localBin, { recursive: true });
    mkdirSync(userBin, { recursive: true });
    chmodSync(CLI_ENTRY, 0o755);
    chmodSync(MCP_ENTRY, 0o755);

    writeCliWrapper(join(localBin, "mac-pilot"));
    writeCliWrapper(join(localBin, "chrome-cli"), ["chrome"]);
    writeCliWrapper(join(localBin, "computer-cli"), ["desktop"]);
    writeMcpWrapper(join(localBin, "mac-pilot-mcp"), ["--mode=all"]);

    writeMcpWrapper(join(userBin, "chrome-mcp"), ["--mode=chrome"]);
    writeMcpWrapper(join(userBin, "computer-mcp"), ["--mode=computer"]);
    nativeMessagingHosts = installNativeMessagingHost(home);
  }

  const detectedClients: string[] = [];
  const updatedConfigs: string[] = [];
  const skippedDueToNative: Array<{ client: string; reason: string }> = [];

  for (const spec of specs) {
    if (!requestedIds.includes(spec.id)) continue;
    const exists = existsSync(spec.configPath);
    if (!exists && isAutoOrAll) continue;

    if (!exists && !isAutoOrAll) {
      if (dryRun) {
        detectedClients.push(spec.id);
        updatedConfigs.push(`${spec.id}:${spec.configPath} (would create)`);
        continue;
      }
      mkdirSync(dirname(spec.configPath), { recursive: true });
      const initial = spec.format.startsWith("json") ? "{}\n" : "";
      writeFileSync(spec.configPath, initial);
    }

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

    if (applyClientConfig(spec, spec.configPath, userBin, true)) {
      updatedConfigs.push(`${spec.id}:${spec.configPath}`);
    }
    if (spec.id === "agy" && updateAgyRoutingRule(home)) {
      updatedConfigs.push("agy:mac-pilot.md");
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        dryRun,
        mode: clientExpr,
        tokenPath: getTokenPath(),
        cliLinks: [
          join(localBin, "mac-pilot"),
          join(localBin, "chrome-cli"),
          join(localBin, "computer-cli"),
          join(localBin, "mac-pilot-mcp"),
        ],
        mcpWrappers: [join(userBin, "chrome-mcp"), join(userBin, "computer-mcp")],
        detectedClients,
        cliReadyAgents: CLI_COMPATIBLE_AGENTS,
        updatedConfigs,
        skippedDueToNative,
        nativeMessagingHosts: dryRun ? [getNativeMessagingManifestPath(home)] : nativeMessagingHosts,
        extensionId: EXTENSION_ID,
        extensionDir: EXTENSION_DIR,
      },
      null,
      2
    )
  );
}

export async function runDoctor() {
  const home = homedir();
  const localBin = join(home, ".local", "bin");
  const tokenPath = getTokenPath();
  const checks: Array<{ name: string; status: "ok" | "warn" | "fail"; detail: string }> = [];

  if (existsSync(tokenPath)) {
    const mode = (statSync(tokenPath).mode & 0o777).toString(8);
    checks.push({
      name: "Auth Token",
      status: mode === "600" ? "ok" : "warn",
      detail: `${tokenPath} (mode ${mode})`,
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

  const nmPath = getNativeMessagingManifestPath(home);
  let nmStatus: "ok" | "warn" | "fail" = "warn";
  let nmDetail = "Missing; run mac-pilot init";
  if (existsSync(nmPath)) {
    try {
      const nm = JSON.parse(readFileSync(nmPath, "utf8")) as { path?: string; allowed_origins?: string[] };
      const targetPath = String(nm.path || "");
      const hasOrigin = Array.isArray(nm.allowed_origins) && nm.allowed_origins.includes(`chrome-extension://${EXTENSION_ID}/`);
      const targetExists = Boolean(targetPath) && existsSync(targetPath);
      const inDocuments = targetPath.startsWith(join(home, "Documents"));
      if (!targetExists) {
        nmStatus = "fail";
        nmDetail = `Target missing: ${targetPath || "(empty)"}`;
      } else if (!hasOrigin) {
        nmStatus = "fail";
        nmDetail = `Manifest missing extension origin chrome-extension://${EXTENSION_ID}/`;
      } else if (inDocuments) {
        nmStatus = "warn";
        nmDetail = `Target inside ~/Documents may be blocked by macOS TCC: ${targetPath}`;
      } else {
        nmStatus = "ok";
        nmDetail = `${nmPath} -> ${targetPath}`;
      }
    } catch {
      nmStatus = "fail";
      nmDetail = `Invalid JSON in ${nmPath}`;
    }
  }
  checks.push({
    name: "Native Messaging Host",
    status: nmStatus,
    detail: nmDetail,
  });

  for (const binName of ["mac-pilot", "chrome-cli", "computer-cli", "mac-pilot-mcp"]) {
    const p = join(localBin, binName);
    checks.push({
      name: `PATH:${binName}`,
      status: existsSync(p) ? "ok" : "fail",
      detail: existsSync(p) ? p : "Missing wrapper",
    });
  }

  const agyCfg = join(home, ".gemini", "config", "mcp_config.json");
  if (existsSync(agyCfg)) {
    try {
      const data = JSON.parse(stripJsonc(readFileSync(agyCfg, "utf8"))) as { mcpServers?: Record<string, any> };
      const hasChrome = Boolean(data.mcpServers?.chrome && !data.mcpServers.chrome.disabled);
      const hasComp = Boolean(data.mcpServers?.computer && !data.mcpServers.computer.disabled);
      checks.push({
        name: "AGY MCP Config",
        status: hasChrome && hasComp ? "ok" : "warn",
        detail: `chrome=${hasChrome} computer=${hasComp}`,
      });
    } catch (err) {
      checks.push({
        name: "AGY MCP Config",
        status: "fail",
        detail: `Malformed JSON in ${agyCfg}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  for (const c of checks) {
    const icon = c.status === "ok" ? "✓" : c.status === "warn" ? "!" : "✗";
    console.log(`  ${icon} ${c.name}: ${c.detail}`);
  }
  if (checks.some((c) => c.status === "fail")) process.exit(1);
}
