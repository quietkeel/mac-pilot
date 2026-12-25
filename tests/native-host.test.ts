import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXTENSION_ID, NATIVE_HOST_BIN, NATIVE_HOST_NAME, PROJECT_ROOT } from "../packages/core/protocol.ts";
import { getOrCreateToken } from "../packages/core/token.ts";
import { getInstalledNativeHostBin, installNativeMessagingHost } from "../packages/cli/installer.ts";
import { encodeNativeMessage } from "../packages/native-host/host.ts";

const TEST_PORT = 19296;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEST_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mac-pilot-cfg-nm-"));
process.env.MAC_PILOT_CONFIG_DIR = TEST_CONFIG_DIR;
const TOKEN = getOrCreateToken();

let daemonProc: ChildProcess;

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
  throw new Error("native-host test daemon did not start");
});

afterAll(() => {
  daemonProc?.kill();
  rmSync(TEST_CONFIG_DIR, { recursive: true, force: true });
});

describe("Native Messaging Host & Deterministic Extension ID", () => {
  test("manifest key deterministically derives EXTENSION_ID and declares nativeMessaging", () => {
    const m = JSON.parse(readFileSync(join(PROJECT_ROOT, "packages/chrome-extension/manifest.json"), "utf8"));
    expect(m.permissions).toContain("nativeMessaging");
    expect(typeof m.key).toBe("string");

    const der = Buffer.from(m.key, "base64");
    const hash = createHash("sha256").update(der).digest();
    const derivedId = Array.from(hash.subarray(0, 16))
      .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 0xf)))
      .join("");
    expect(derivedId).toBe(EXTENSION_ID);
  });

  test("installNativeMessagingHost writes valid Chrome NativeMessagingHosts manifest", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "mac-pilot-nm-home-"));
    try {
      const written = installNativeMessagingHost(fakeHome);
      expect(written.length).toBeGreaterThanOrEqual(1);
      const parsed = JSON.parse(readFileSync(written[0], "utf8"));
      expect(parsed.name).toBe(NATIVE_HOST_NAME);
      expect(parsed.path).toBe(getInstalledNativeHostBin(fakeHome));
      expect(parsed.type).toBe("stdio");
      expect(parsed.allowed_origins).toEqual([`chrome-extension://${EXTENSION_ID}/`]);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  test("native host bridges 4-byte LE stdio frames to daemon WS and handles RPC", async () => {
    const host = spawn(NATIVE_HOST_BIN, [`chrome-extension://${EXTENSION_ID}/`], {
      env: { ...process.env, MAC_PILOT_PORT: String(TEST_PORT), MAC_PILOT_CONFIG_DIR: TEST_CONFIG_DIR },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const frames: any[] = [];
    let buf = Buffer.alloc(0);
    host.stdout!.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
        buf = buf.subarray(4 + len);
        frames.push(msg);
        if (msg.id && msg.method === "list_tabs") {
          host.stdin!.write(encodeNativeMessage({ id: msg.id, ok: true, result: { tabs: [{ id: 9, active: true }] } }));
        }
      }
    });

    try {
      // Wait for bridge_status connected=true
      for (let i = 0; i < 40; i++) {
        if (frames.some((f) => f.type === "bridge_status" && f.connected === true)) break;
        await Bun.sleep(50);
      }
      expect(frames.some((f) => f.type === "bridge_status" && f.connected === true)).toBe(true);

      // RPC from daemon should flow through native host to fake extension and back
      const res = await fetch(`${BASE}/rpc`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
        },
        body: JSON.stringify({ method: "list_tabs", params: {} }),
      });
      const data = (await res.json()) as any;
      expect(res.status).toBe(200);
      expect(data.ok).toBe(true);
      expect(data.result.tabs[0].id).toBe(9);
    } finally {
      host.stdin!.end();
      host.kill();
    }
  });

  test("installed bundled native host auto-spawns daemon on cold start", async () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "mac-pilot-cold-home-"));
    const coldPort = 19295;
    const coldCfgDir = mkdtempSync(join(tmpdir(), "mac-pilot-cold-cfg-"));
    let spawnedPid: number | null = null;
    try {
      installNativeMessagingHost(fakeHome);
      const installedBin = getInstalledNativeHostBin(fakeHome);
      const host = spawn(installedBin, [`chrome-extension://${EXTENSION_ID}/`], {
        env: {
          HOME: fakeHome,
          PATH: "/usr/bin:/bin",
          MAC_PILOT_PORT: String(coldPort),
          MAC_PILOT_CONFIG_DIR: coldCfgDir,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });

      const frames: any[] = [];
      let buf = Buffer.alloc(0);
      host.stdout!.on("data", (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 4) {
          const len = buf.readUInt32LE(0);
          if (buf.length < 4 + len) break;
          frames.push(JSON.parse(buf.subarray(4, 4 + len).toString("utf8")));
          buf = buf.subarray(4 + len);
        }
      });

      try {
        for (let i = 0; i < 60; i++) {
          if (frames.some((f) => f.type === "bridge_status" && f.connected === true)) break;
          await Bun.sleep(100);
        }
        expect(frames.some((f) => f.type === "bridge_status" && f.connected === true)).toBe(true);

        const healthRes = await fetch(`http://127.0.0.1:${coldPort}/health`);
        expect(healthRes.ok).toBe(true);
        const health = (await healthRes.json()) as any;
        spawnedPid = health.pid;
        expect(health.extensionConnected).toBe(true);
      } finally {
        host.stdin!.end();
        host.kill();
      }
    } finally {
      if (spawnedPid) {
        try { process.kill(spawnedPid); } catch {}
      }
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(coldCfgDir, { recursive: true, force: true });
    }
  });
});
