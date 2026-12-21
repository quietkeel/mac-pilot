import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_BUNDLE_BIN, APP_BUNDLE_PATH, PROJECT_ROOT } from "../packages/core/protocol.ts";
import { getOrCreateToken } from "../packages/core/token.ts";
import { clearActionCache } from "../packages/daemon/cache.ts";

const TEST_PORT = 19297;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEST_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mac-pilot-cfg-v3-"));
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
    env: {
      ...process.env,
      MAC_PILOT_PORT: String(TEST_PORT),
      MAC_PILOT_NO_OVERLAY: "1",
      MAC_PILOT_CONFIG_DIR: TEST_CONFIG_DIR,
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await Bun.sleep(50);
  }
  throw new Error("v3 test daemon did not start");
});

afterAll(() => {
  daemonProc?.kill();
  rmSync(TEST_CONFIG_DIR, { recursive: true, force: true });
});

describe("mac-pilot v3.0 Desktop AX + Cross-App Macros", () => {
  test("MacPilot.app bundle exists and is executable", () => {
    expect(existsSync(APP_BUNDLE_PATH)).toBe(true);
    expect(existsSync(APP_BUNDLE_BIN)).toBe(true);
  });

  test("desktop.list_windows, single-window ScreenCaptureKit screenshot, and cross-app macro", async () => {
    clearActionCache();

    // 1. Health reports v3.0.0
    const h = (await (await fetch(`${BASE}/health`)).json()) as any;
    expect(h.version).toBe("3.0.0");

    // 2. list_windows
    const winsRes = await rpc("desktop.list_windows");
    expect(winsRes.status).toBe(200);
    expect(winsRes.data.ok).toBe(true);
    const wins = winsRes.data.result.windows as Array<{ windowId: number; app: string }>;
    expect(Array.isArray(wins)).toBe(true);
    expect(wins.length).toBeGreaterThan(0);

    // 3. Single-window screenshot via ScreenCaptureKit
    const wid = wins[0].windowId;
    const shotRes = await rpc("desktop.screenshot", { window_id: wid });
    expect(shotRes.status).toBe(200);
    expect(shotRes.data.ok).toBe(true);
    const raw = Buffer.from(shotRes.data.result.image.data, "base64");
    expect(raw[0]).toBe(0xff);
    expect(raw[1]).toBe(0xd8);

    // 4. Cross-app macro (Chrome act + Desktop cursor_position)
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ext?token=${TOKEN}`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = (e) => reject(e);
    });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "ping") return;
      if (msg.method === "snapshot") {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: { tabId: 88, url: "https://example.com/v3", tree: "tabId=88 refs=1\n- button \"Save\" [ref=e1]" } }));
      } else if (msg.method === "click") {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: { tabId: 88, clicked: [10, 10] } }));
      }
    };

    expect((await rpc("macro_start", { name: "cross-v3" })).data.ok).toBe(true);
    expect((await rpc("act", { tabId: 88, target: "Save", operation: "click" })).data.ok).toBe(true);
    expect((await rpc("desktop.cursor_position")).data.ok).toBe(true);
    const stopped = await rpc("macro_stop");
    expect(stopped.data.result.stepCount).toBe(2);

    const replayed = await rpc("macro_replay", { name: "cross-v3", tabId: 88 });
    expect(replayed.data.ok).toBe(true);
    expect(replayed.data.result.steps.map((s: any) => s.method)).toEqual(["act", "desktop.cursor_position"]);

    // 5. Single-window screenshot with nonexistent app must fail (never fall back to full desktop)
    const badShot = await rpc("desktop.screenshot", { app: "NoSuchAppXYZ999" });
    expect(badShot.data.ok).toBe(false);
    expect(badShot.data.error).toContain("No visible window found");

    ws.close();
  }, 15000);
});
