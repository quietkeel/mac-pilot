import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packages/core/protocol.ts";
import { getOrCreateToken } from "../packages/core/token.ts";
import { clearActionCache, makeActionCacheKey } from "../packages/daemon/cache.ts";

const TEST_PORT = 19298;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEST_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mac-pilot-cfg-v2-"));
process.env.MAC_PILOT_CONFIG_DIR = TEST_CONFIG_DIR;
const TOKEN = getOrCreateToken();

let daemonProc: ChildProcess;

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const res = await fetch(`${BASE}/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ method, params }),
  });
  return { status: res.status, data: (await res.json()) as any };
}

beforeAll(async () => {
  daemonProc = spawn(process.execPath, ["run", join(PROJECT_ROOT, "packages/daemon/server.ts")], {
    env: { ...process.env, MAC_PILOT_PORT: String(TEST_PORT), MAC_PILOT_CONFIG_DIR: TEST_CONFIG_DIR },
    stdio: "ignore",
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await Bun.sleep(50);
  }
  throw new Error("v2 test daemon did not start");
});

afterAll(() => {
  daemonProc?.kill();
  rmSync(TEST_CONFIG_DIR, { recursive: true, force: true });
});

describe("mac-pilot v2.0 Features", () => {
  test("extension manifest is v3.0.0 with storage permission", () => {
    const m = JSON.parse(readFileSync(join(PROJECT_ROOT, "packages/chrome-extension/manifest.json"), "utf8"));
    expect(m.version).toBe("3.0.0");
    expect(m.permissions).toContain("storage");
  });

  test("action cache hit, macro recording/replay, and debug RPC passthrough", async () => {
    clearActionCache();

    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ext?token=${TOKEN}`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = (e) => reject(e);
    });

    const calls: string[] = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "ping") return;
      calls.push(msg.method);
      if (msg.method === "snapshot") {
        ws.send(
          JSON.stringify({
            id: msg.id,
            ok: true,
            result: {
              tabId: 77,
              url: "https://example.com/v2test",
              tree: "tabId=77 url=https://example.com/v2test refs=1\n- button \"Continue\" [ref=e1]",
            },
          })
        );
      } else if (msg.method === "click") {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: { tabId: 77, clicked: [50, 50] } }));
      } else if (msg.method === "read_network_body") {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: { tabId: 77, requestId: msg.params.requestId, body: "{\"ok\":true}" } }));
      } else if (msg.method === "storage") {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: { tabId: 77, op: msg.params.op, cookies: [] } }));
      } else if (msg.method === "emulate_viewport") {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: { tabId: 77, width: msg.params.width, height: msg.params.height } }));
      }
    };

    // 1. First act -> cache miss, saves cache
    const first = await rpc("act", { tabId: 77, target: "Continue", operation: "click" });
    expect(first.status).toBe(200);
    expect(first.data.result.cacheHit).toBe(false);

    // 2. Macro record -> second act (cacheHit: true) -> macro stop -> macro replay
    expect((await rpc("macro_start", { name: "test-flow" })).data.ok).toBe(true);
    const second = await rpc("act", { tabId: 77, target: "Continue", operation: "click" });
    expect(second.data.result.cacheHit).toBe(true);
    const stopped = await rpc("macro_stop");
    expect(stopped.data.result.stepCount).toBe(1);

    const list = await rpc("macro_list");
    expect(list.data.result.macros.some((m: any) => m.name === "test-flow")).toBe(true);

    const replayed = await rpc("macro_replay", { name: "test-flow", tabId: 77 });
    expect(replayed.data.ok).toBe(true);
    expect(replayed.data.result.steps.length).toBe(1);

    // 3. New debug RPC passthroughs
    expect((await rpc("read_network_body", { tabId: 77, requestId: "req-1" })).data.result.body).toBe("{\"ok\":true}");
    expect((await rpc("storage", { tabId: 77, op: "get_cookies" })).data.result.op).toBe("get_cookies");
    expect((await rpc("emulate_viewport", { tabId: 77, width: 390, height: 844, mobile: true })).data.result.width).toBe(390);

    // 4. Clear cache
    const cleared = await rpc("cache_clear");
    expect(cleared.data.result.cleared).toBeGreaterThanOrEqual(1);

    ws.close();
  });

  test("desktop:// action cache keys isolate distinct apps", () => {
    const k1 = makeActionCacheKey("desktop://finder", "click", "New Folder");
    const k2 = makeActionCacheKey("desktop://safari", "click", "New Folder");
    expect(k1).not.toBe(k2);
    expect(k1).toContain("desktop://finder");
    expect(k2).toContain("desktop://safari");
  });
});
