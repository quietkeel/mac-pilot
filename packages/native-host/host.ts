#!/usr/bin/env bun
/**
 * Chrome Native Messaging Host for mac-pilot.
 *
 * Runs outside Chrome (spawned on-demand by Chrome via stdio) and bridges
 * 4-byte LE length-prefixed JSON messages to the local mac-pilot daemon
 * WebSocket endpoint (ws://127.0.0.1:<port>/ext).
 *
 * Keeping daemon probing, auto-spawn, and WebSocket reconnection inside this
 * host process prevents Chrome MV3 Service Workers from logging
 * net::ERR_CONNECTION_REFUSED errors on startup or daemon restarts.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { DEFAULT_PORT, EXTENSION_ID, PROJECT_ROOT } from "../core/protocol.ts";
import { getOrCreateToken } from "../core/token.ts";

const TOKEN = getOrCreateToken();
const originArg = process.argv[2] && process.argv[2].startsWith("chrome-extension://")
  ? process.argv[2].replace(/\/+$/, "")
  : `chrome-extension://${EXTENSION_ID}`;
const WS_URL = `ws://127.0.0.1:${DEFAULT_PORT}/ext?token=${encodeURIComponent(TOKEN)}`;
const HEALTH_URL = `http://127.0.0.1:${DEFAULT_PORT}/health`;
const SERVER_ENTRY = process.env.MAC_PILOT_DAEMON_ENTRY || join(PROJECT_ROOT, "packages/daemon/server.ts");

let ws: WebSocket | null = null;
let wsConnecting = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let backoffMs = 500;
let shuttingDown = false;
let spawnInFlight = false;

/** Write one Chrome Native Messaging frame (4-byte uint32 LE + UTF-8 JSON). */
export function encodeNativeMessage(payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}

function sendToExtension(payload: unknown) {
  if (shuttingDown) return;
  try {
    process.stdout.write(encodeNativeMessage(payload));
  } catch {}
}

async function isDaemonHealthy(): Promise<boolean> {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDaemonRunning(): Promise<void> {
  if (spawnInFlight) return;
  if (await isDaemonHealthy()) return;
  spawnInFlight = true;
  try {
    const child = spawn(process.execPath, ["run", SERVER_ENTRY], {
      cwd: PROJECT_ROOT,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    for (let i = 0; i < 15; i++) {
      await Bun.sleep(150);
      if (await isDaemonHealthy()) break;
    }
  } catch {
  } finally {
    spawnInFlight = false;
  }
}

function scheduleReconnect() {
  if (shuttingDown || reconnectTimer) return;
  const delay = backoffMs;
  backoffMs = Math.min(10000, backoffMs * 2);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectWs();
  }, delay);
}

async function connectWs() {
  if (shuttingDown || wsConnecting) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  wsConnecting = true;
  try {
    await ensureDaemonRunning();
    if (shuttingDown) return;

    const sock = new WebSocket(WS_URL, { headers: { Origin: originArg } } as any);
    if (ws && ws !== sock) {
      try { ws.close(); } catch {}
    }
    ws = sock;

    sock.onopen = () => {
      if (ws !== sock) return;
      backoffMs = 500;
      sendToExtension({ type: "bridge_status", connected: true });
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({ type: "ping" })); } catch {}
        }
      }, 20000);
    };

    sock.onmessage = (event) => {
      if (ws !== sock) return;
      try {
        const msg = JSON.parse(String(event.data));
        if (msg?.type === "pong") return;
        sendToExtension(msg);
      } catch {}
    };

    sock.onclose = () => {
      if (ws !== sock) return;
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      ws = null;
      sendToExtension({ type: "bridge_status", connected: false });
      scheduleReconnect();
    };

    sock.onerror = () => {};
  } catch {
    ws = null;
    sendToExtension({ type: "bridge_status", connected: false });
    scheduleReconnect();
  } finally {
    wsConnecting = false;
  }
}

function handleExtensionMessage(msg: Record<string, unknown>) {
  if (msg?.type === "reconnect") {
    backoffMs = 500;
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
    void connectWs();
    return;
  }
  if (msg?.type === "ping") {
    sendToExtension({
      type: "bridge_status",
      connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
    });
    return;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {}
  } else if (msg?.id != null) {
    sendToExtension({
      id: msg.id,
      ok: false,
      error: "mac-pilot daemon is starting or disconnected",
    });
  }
}

function startStdinReader() {
  let buf = Buffer.alloc(0);

  process.stdin.on("data", (chunk: Buffer) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (len > 64 * 1024 * 1024) {
        shutdown();
        return;
      }
      if (buf.length < 4 + len) break;
      const body = buf.subarray(4, 4 + len).toString("utf8");
      buf = buf.subarray(4 + len);
      try {
        const msg = JSON.parse(body) as Record<string, unknown>;
        handleExtensionMessage(msg);
      } catch {}
    }
  });

  process.stdin.on("end", shutdown);
  process.stdin.on("close", shutdown);
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (pingTimer) clearInterval(pingTimer);
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }
  process.exit(0);
}

if (import.meta.main) {
  startStdinReader();
  void connectWs();
}
