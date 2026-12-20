import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { getOrCreateToken } from "../packages/core/token.ts";
import { findBestMatch } from "../packages/daemon/semantic.ts";

const TEST_PORT = 19299;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TOKEN = getOrCreateToken();

let daemonProc: ChildProcess;

beforeAll(async () => {
  daemonProc = spawn("/Users/zysuccess/.bun/bin/bun", ["run", "/Users/zysuccess/Documents/Project/mac-pilot/packages/daemon/server.ts"], {
    env: { ...process.env, MAC_PILOT_PORT: String(TEST_PORT) },
    stdio: "ignore",
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await Bun.sleep(50);
  }
  throw new Error("Test daemon did not start");
});

afterAll(() => {
  daemonProc?.kill();
});

describe("Semantic AX Tree Matcher", () => {
  const sampleTree = [
    "tabId=10 title=\"Login\" url=https://example.com refs=3",
    "- heading \"Welcome\" [level=1]",
    "- textbox \"Email address\" [ref=e1]",
    "- button \"Cancel\" [ref=e2]",
    "- button \"Sign in\" [ref=e3]",
  ].join("\n");

  test("matches button for click operation", () => {
    const m = findBestMatch(sampleTree, "Sign in", "click");
    expect(m).not.toBeNull();
    expect(m?.ref).toBe("e3");
  });

  test("matches textbox for type operation", () => {
    const m = findBestMatch(sampleTree, "Email", "type");
    expect(m).not.toBeNull();
    expect(m?.ref).toBe("e1");
  });
});

describe("Daemon Security & CSWSH Protection", () => {
  test("rejects POST /rpc without Bearer token with 401", async () => {
    const res = await fetch(`${BASE}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "list_tabs" }),
    });
    expect(res.status).toBe(401);
  });

  test("rejects WS /ext with malicious web Origin (403)", async () => {
    const res = await fetch(`${BASE}/ext`, {
      headers: {
        Origin: "https://evil.example.com",
        Upgrade: "websocket",
        Connection: "Upgrade",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
      },
    });
    expect(res.status).toBe(403);
  });

  test("allows WS /ext with valid token and routes semantic act + MCP", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ext?token=${TOKEN}`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = (e) => reject(e);
    });

    const seenMethods: string[] = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "ping") return;
      seenMethods.push(msg.method);
      if (msg.method === "snapshot") {
        ws.send(
          JSON.stringify({
            id: msg.id,
            ok: true,
            result: {
              tabId: 42,
              tree: "tabId=42 refs=2\n- textbox \"Search\" [ref=e1]\n- button \"Submit\" [ref=e2]",
            },
          })
        );
      } else if (msg.method === "click") {
        ws.send(
          JSON.stringify({
            id: msg.id,
            ok: true,
            result: { tabId: 42, clicked: [100, 200], ref: msg.params.ref },
          })
        );
      }
    };

    const actRes = await fetch(`${BASE}/rpc`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({ method: "act", params: { tabId: 42, target: "Submit", operation: "click" } }),
    });
    const actJson = (await actRes.json()) as any;
    expect(actRes.status).toBe(200);
    expect(actJson.ok).toBe(true);
    expect(actJson.result.matched.ref).toBe("e2");
    expect(seenMethods).toEqual(["snapshot", "click"]);

    // Test MCP stdio server with InitializeResult.instructions
    const mcp = spawn("/Users/zysuccess/.bun/bin/bun", ["run", "/Users/zysuccess/Documents/Project/mac-pilot/packages/mcp/index.ts"], {
      env: { ...process.env, MAC_PILOT_PORT: String(TEST_PORT) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines: string[] = [];
    let buf = "";
    mcp.stdout!.on("data", (d: Buffer) => {
      buf += d.toString();
      let idx: number;
      while ((idx = buf.indexOf("\n")) !== -1) {
        lines.push(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
      }
    });
    async function rpc(req: Record<string, unknown>) {
      const before = lines.length;
      mcp.stdin!.write(JSON.stringify(req) + "\n");
      if (req.id === undefined) return null;
      for (let i = 0; i < 100; i++) {
        if (lines.length > before) return JSON.parse(lines[before]);
        await Bun.sleep(25);
      }
      throw new Error("MCP timeout");
    }

    const r1 = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {} } });
    expect(r1.result.serverInfo.name).toBe("mac-pilot");
    expect(typeof r1.result.instructions).toBe("string");
    expect(r1.result.instructions.length).toBeGreaterThan(20);

    await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
    const r2 = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(r2.result.tools.map((t: any) => t.name)).toEqual(["chrome", "computer"]);
    expect(r2.result.tools[0].inputSchema.properties.action.enum).toContain("act");

    const r3 = await rpc({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "chrome", arguments: { action: "act", tabId: 42, target: "Submit" } },
    });
    expect(r3.result.isError).toBe(false);
    expect(r3.result.content[0].text).toContain("e2");

    ws.close();
    mcp.stdin!.end();
    mcp.kill();
  });
});
