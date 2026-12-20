import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyClientConfig, CLI_COMPATIBLE_AGENTS } from "../packages/cli/installer.ts";

describe("mac-pilot Installer & Open-Source Packaging", () => {
  test("mac-pilot init --client auto --dry-run detects Rudder agents and skips native Claude/Codex", () => {
    const res = spawnSync(
      "/Users/zysuccess/.bun/bin/bun",
      ["run", "/Users/zysuccess/Documents/Project/mac-pilot/packages/cli/index.ts", "init", "--client", "auto", "--dry-run"],
      { encoding: "utf8" }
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
  });

  test("applyClientConfig writes all 6 config formats idempotently in isolated temp dir", () => {
    const dir = mkdtempSync(join(tmpdir(), "mac-pilot-inst-"));
    const userBin = "/Users/zysuccess/bin";
    try {
      // 1. Standard JSON (gemini)
      const geminiPath = join(dir, "gemini.json");
      writeFileSync(geminiPath, JSON.stringify({ security: { auth: "ok" } }));
      expect(applyClientConfig({ id: "gemini", format: "json-mcpServers" }, geminiPath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "gemini", format: "json-mcpServers" }, geminiPath, userBin, false)).toBe(true);
      const geminiObj = JSON.parse(readFileSync(geminiPath, "utf8"));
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

      // 6. Goose YAML & Minimax YAML - idempotent
      const goosePath = join(dir, "goose.yaml");
      writeFileSync(goosePath, "GOOSE_MODEL: deepseek-flash\n");
      expect(applyClientConfig({ id: "goose", format: "goose-yaml" }, goosePath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "goose", format: "goose-yaml" }, goosePath, userBin, false)).toBe(true);
      const gooseText = readFileSync(goosePath, "utf8");
      expect(gooseText).toContain("extensions:");
      expect(gooseText.match(/mac-pilot-chrome:/g)?.length).toBe(1);

      const mmPath = join(dir, "minimax.yaml");
      writeFileSync(mmPath, "logLevel: info\n");
      expect(applyClientConfig({ id: "minimax-code", format: "minimax-yaml" }, mmPath, userBin, false)).toBe(true);
      expect(applyClientConfig({ id: "minimax-code", format: "minimax-yaml" }, mmPath, userBin, false)).toBe(true);
      const mmText = readFileSync(mmPath, "utf8");
      expect(mmText).toContain("mcpServers:");
      expect(mmText.match(/mac-pilot-chrome:/g)?.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("SKILL.md and README.md contain required open-source sections", () => {
    const skillPath = "/Users/zysuccess/Documents/Project/mac-pilot/skills/mac-pilot/SKILL.md";
    const readmePath = "/Users/zysuccess/Documents/Project/mac-pilot/README.md";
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
