import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyClientConfig, CLI_COMPATIBLE_AGENTS, stripJsonc } from "../packages/cli/installer.ts";
import { PROJECT_ROOT } from "../packages/core/protocol.ts";

describe("mac-pilot Installer & Open-Source Packaging", () => {
  test("mac-pilot init --client auto --dry-run detects Rudder agents in isolated fake HOME and skips native Claude/Codex", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "mac-pilot-home-"));
    try {
      const files: Array<[string, string]> = [
        [join(fakeHome, ".gemini/config/mcp_config.json"), "{}"],
        [join(fakeHome, ".gemini/settings.json"), "{}"],
        [join(fakeHome, ".copilot/mcp-config.json"), "{}"],
        [join(fakeHome, ".pi/agent/mcp.json"), "{}"],
        [join(fakeHome, ".grok/config.toml"), ""],
        [join(fakeHome, ".kimi-code/config.toml"), ""],
        [join(fakeHome, ".config/goose/config.yaml"), "extensions: {}\n"],
        [join(fakeHome, ".minimax/config.yaml"), "mcpServers: {}\n"],
        [join(fakeHome, ".claude.json"), "{}"],
        [join(fakeHome, ".codex/config.toml"), 'mcp_servers = ["computer-use@openai-bundled"]\n'],
      ];
      for (const [p, content] of files) {
        mkdirSync(join(p, ".."), { recursive: true });
        writeFileSync(p, content);
      }

      const res = spawnSync(
        process.execPath,
        ["run", join(PROJECT_ROOT, "packages/cli/index.ts"), "init", "--client", "auto", "--dry-run"],
        { encoding: "utf8", env: { ...process.env, HOME: fakeHome, MAC_PILOT_CONFIG_DIR: join(fakeHome, ".config/mac-pilot") } }
      );
      expect(res.status).toBe(0);
      const out = JSON.parse(res.stdout);
      expect(out.ok).toBe(true);
      expect(out.dryRun).toBe(true);
      for (const id of ["agy", "gemini", "copilot", "pi", "grok", "kimi", "goose", "minimax-code"]) {
        expect(out.detectedClients).toContain(id);
      }
      const skippedClients = (out.skippedDueToNative || []).map((s: any) => s.client);
      expect(skippedClients).toContain("claude");
      expect(skippedClients).toContain("codex");
      expect(CLI_COMPATIBLE_AGENTS).toEqual(["codebuddy", "deepseek-harness", "mimo-code", "zcode"]);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  test("mac-pilot init --client agy writes mac-pilot.md without clobbering tool-routing.md, and rejects unknown client", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "mac-pilot-agy-"));
    try {
      const rulesDir = join(fakeHome, ".gemini/config/rules");
      mkdirSync(rulesDir, { recursive: true });
      const personalRouting = join(rulesDir, "tool-routing.md");
      writeFileSync(personalRouting, "# Personal Routing\nKeep me intact\n");
      writeFileSync(join(fakeHome, ".gemini/config/mcp_config.json"), "// JSONC comment\n{\n  \"mcpServers\": {},\n}\n");

      const okRes = spawnSync(
        process.execPath,
        ["run", join(PROJECT_ROOT, "packages/cli/index.ts"), "init", "--client", "agy"],
        { encoding: "utf8", env: { ...process.env, HOME: fakeHome, MAC_PILOT_CONFIG_DIR: join(fakeHome, ".config/mac-pilot") } }
      );
      expect(okRes.status).toBe(0);
      expect(readFileSync(personalRouting, "utf8")).toContain("Keep me intact");
      expect(existsSync(join(rulesDir, "mac-pilot.md"))).toBe(true);
      expect(existsSync(join(fakeHome, ".local/bin/mac-pilot-mcp"))).toBe(true);

      const badRes = spawnSync(
        process.execPath,
        ["run", join(PROJECT_ROOT, "packages/cli/index.ts"), "init", "--client", "cursro"],
        { encoding: "utf8", env: { ...process.env, HOME: fakeHome, MAC_PILOT_CONFIG_DIR: join(fakeHome, ".config/mac-pilot") } }
      );
      expect(badRes.status).not.toBe(0);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  test("applyClientConfig writes all 6 config formats (including JSONC & empty YAML dicts) idempotently", () => {
    const dir = mkdtempSync(join(tmpdir(), "mac-pilot-inst-"));
    const userBin = join(dir, "bin");
    try {
      // 1. Standard JSONC (gemini) + string-literal comma preservation
      const rawJsonc = '// user comment\n{\n  "note": "keep, ] comma",\n  "security": { "auth": "ok", },\n}\n';
      expect(JSON.parse(stripJsonc(rawJsonc)).note).toBe("keep, ] comma");
      const geminiPath = join(dir, "gemini.json");
      writeFileSync(geminiPath, rawJsonc);
      expect(applyClientConfig({ id: "gemini", format: "json-mcpServers" }, geminiPath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "gemini", format: "json-mcpServers" }, geminiPath, userBin, false)).toBe(true);
      const geminiObj = JSON.parse(readFileSync(geminiPath, "utf8"));
      expect(geminiObj.note).toBe("keep, ] comma");
      expect(geminiObj.security.auth).toBe("ok");
      expect(geminiObj.mcpServers["mac-pilot-chrome"].command).toBe(`${userBin}/chrome-mcp`);

      // 2. Copilot JSON
      const copilotPath = join(dir, "copilot.json");
      writeFileSync(copilotPath, JSON.stringify({ mcpServers: {} }));
      expect(applyClientConfig({ id: "copilot", format: "json-copilot" }, copilotPath, userBin, false)).toBe(true);
      const copilotObj = JSON.parse(readFileSync(copilotPath, "utf8"));
      expect(copilotObj.mcpServers["mac-pilot-chrome"].type).toBe("stdio");
      expect(copilotObj.mcpServers["mac-pilot-chrome"].tools).toEqual(["*"]);

      // 3. Pi JSON
      const piPath = join(dir, "pi.json");
      writeFileSync(piPath, JSON.stringify({ mcpServers: {} }));
      expect(applyClientConfig({ id: "pi", format: "json-pi" }, piPath, userBin, false)).toBe(true);
      const piObj = JSON.parse(readFileSync(piPath, "utf8"));
      expect(piObj.mcpServers["mac-pilot-chrome"].exposure).toBe("direct");

      // 4. OpenCode JSON (mcp root key)
      const ocPath = join(dir, "opencode.json");
      writeFileSync(ocPath, JSON.stringify({ model: "test" }));
      expect(applyClientConfig({ id: "opencode", format: "json-opencode" }, ocPath, userBin, false)).toBe(true);
      const ocObj = JSON.parse(readFileSync(ocPath, "utf8"));
      expect(ocObj.mcp["mac-pilot-chrome"].type).toBe("local");

      // 5. TOML (grok / kimi / codex) - idempotent
      const tomlPath = join(dir, "grok.toml");
      writeFileSync(tomlPath, "default_model = \"grok\"\n");
      expect(applyClientConfig({ id: "grok", format: "toml" }, tomlPath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "grok", format: "toml" }, tomlPath, userBin, false)).toBe(true);
      const tomlText = readFileSync(tomlPath, "utf8");
      expect(tomlText.match(/\[mcp_servers\.mac-pilot-chrome\]/g)?.length).toBe(1);
      expect(tomlText).toContain(`command = "${userBin}/computer-mcp"`);

      // 6. Goose YAML & Minimax YAML with empty `{}` / `null` - idempotent & no duplicate key
      const goosePath = join(dir, "goose.yaml");
      writeFileSync(goosePath, "GOOSE_MODEL: deepseek-flash\nextensions: null # comment\n");
      expect(applyClientConfig({ id: "goose", format: "goose-yaml" }, goosePath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "goose", format: "goose-yaml" }, goosePath, userBin, false)).toBe(true);
      const gooseText = readFileSync(goosePath, "utf8");
      expect(gooseText.match(/^extensions:/gm)?.length).toBe(1);
      expect(gooseText).not.toContain("extensions: null");
      expect(gooseText.match(/mac-pilot-chrome:/g)?.length).toBe(1);

      const mmPath = join(dir, "minimax.yaml");
      writeFileSync(mmPath, "logLevel: info\nmcpServers: []\n");
      expect(applyClientConfig({ id: "minimax-code", format: "minimax-yaml" }, mmPath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "minimax-code", format: "minimax-yaml" }, mmPath, userBin, false)).toBe(true);
      const mmText = readFileSync(mmPath, "utf8");
      expect(mmText.match(/^mcpServers:/gm)?.length).toBe(1);
      expect(mmText).not.toContain("mcpServers: []");
      expect(mmText.match(/mac-pilot-chrome:/g)?.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("SKILL.md and README.md contain required open-source sections", () => {
    const skillPath = join(PROJECT_ROOT, "skills/mac-pilot/SKILL.md");
    const readmePath = join(PROJECT_ROOT, "README.md");
    expect(existsSync(skillPath)).toBe(true);
    expect(existsSync(readmePath)).toBe(true);

    const skill = readFileSync(skillPath, "utf8");
    expect(skill).toContain("name: mac-pilot");
    expect(skill).toContain("chrome-cli");
    expect(skill).toContain("computer-cli");

    const readme = readFileSync(readmePath, "utf8");
    expect(readme).toContain("All 17 Rudder Built-in Agents");
    expect(readme).toContain("Conflict Avoidance");
    expect(readme).toContain("Universal MCP Config");
    expect(readme).toContain("skills/mac-pilot/SKILL.md");
  });
});
