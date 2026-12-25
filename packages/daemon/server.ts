#!/usr/bin/env bun
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEFAULT_PORT, DESKTOP_BIN, EXTENSION_DIR, type SemanticActParams } from "../core/protocol.ts";
import { t } from "../core/i18n.ts";
import { getConfigDir, getOrCreateToken } from "../core/token.ts";
import {
  clearActionCache,
  countActionCache,
  getMacro,
  listMacros,
  saveMacro,
  type MacroStep,
} from "./cache.ts";
import { semanticAct, semanticDesktopAct } from "./semantic.ts";

const PORT = DEFAULT_PORT;
const LOCAL_TOKEN = getOrCreateToken();

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

let extWs: { send: (data: string) => number; close: () => void; data?: { origin?: string } } | null = null;
let extOrigin = "";
let nextId = 1;
const pendingExt = new Map<string, PendingCall>();

// Macro recording state
let recordingName: string | null = null;
let recordedSteps: MacroStep[] = [];
const RECORDABLE_METHODS = new Set([
  "navigate", "act", "click", "type", "key", "scroll", "wait",
  "desktop.act", "desktop.click_ref", "desktop.type_ref", "desktop.focus_app",
  "desktop.left_click", "desktop.type", "desktop.key", "desktop.cursor_position",
]);

// Persistent Swift desktop engine (--stdio)
let desktopProc: ChildProcessWithoutNullStreams | null = null;
let desktopBuf = "";
let desktopNextId = 1;
const pendingDesktop = new Map<string, PendingCall>();

function ensureDesktopProc(): ChildProcessWithoutNullStreams {
  if (desktopProc && !desktopProc.killed && desktopProc.exitCode === null) {
    return desktopProc;
  }
  if (!existsSync(DESKTOP_BIN)) {
    throw new Error(`Swift desktop binary not found at ${DESKTOP_BIN}. Run 'bun run build:desktop'.`);
  }
  const child = spawn(DESKTOP_BIN, ["--stdio"], { stdio: ["pipe", "pipe", "pipe"] });
  desktopProc = child;
  desktopBuf = "";

  child.stdout.on("data", (chunk: Buffer) => {
    desktopBuf += chunk.toString("utf8");
    let idx: number;
    while ((idx = desktopBuf.indexOf("\n")) !== -1) {
      const line = desktopBuf.slice(0, idx).trim();
      desktopBuf = desktopBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as { id?: string; ok?: boolean; error?: string; [k: string]: unknown };
        const id = msg.id != null ? String(msg.id) : "";
        if (!id || !pendingDesktop.has(id)) continue;
        const entry = pendingDesktop.get(id)!;
        pendingDesktop.delete(id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg);
        else entry.reject(new Error(msg.error || "Desktop engine error"));
      } catch {}
    }
  });

  child.stderr.on("data", () => {});

  child.on("error", (err) => {
    if (desktopProc === child) desktopProc = null;
    for (const [id, p] of pendingDesktop) {
      clearTimeout(p.timer);
      p.reject(new Error(`Desktop engine error: ${err.message}`));
      pendingDesktop.delete(id);
    }
  });

  child.on("exit", () => {
    if (desktopProc === child) desktopProc = null;
    for (const [id, p] of pendingDesktop) {
      clearTimeout(p.timer);
      p.reject(new Error("Desktop engine exited unexpectedly"));
      pendingDesktop.delete(id);
    }
  });

  return child;
}

function cleanupDesktopProc() {
  if (desktopProc && !desktopProc.killed) {
    try { desktopProc.kill(); } catch {}
    desktopProc = null;
  }
}

process.on("exit", cleanupDesktopProc);
process.on("SIGINT", () => {
  cleanupDesktopProc();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanupDesktopProc();
  process.exit(0);
});

async function callDesktop(args: Record<string, unknown>, timeoutMs = 20000): Promise<unknown> {
  const child = ensureDesktopProc();
  const id = String(desktopNextId++);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingDesktop.delete(id);
      reject(new Error(`Desktop action '${args.action}' timed out`));
    }, timeoutMs);
    pendingDesktop.set(id, { resolve, reject, timer });
    try {
      child.stdin.write(JSON.stringify({ id, args }) + "\n");
    } catch (err) {
      clearTimeout(timer);
      pendingDesktop.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function callExt(method: string, params: Record<string, unknown>, timeoutMs = 25000): Promise<any> {
  if (!extWs) {
    throw new Error(t("extNotConnected", { dir: EXTENSION_DIR }));
  }
  const id = String(nextId++);
  const resultPromise = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingExt.delete(id);
      reject(new Error(`RPC '${method}' timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    pendingExt.set(id, { resolve, reject, timer });
  });
  try {
    extWs.send(JSON.stringify({ id, method, params }));
  } catch (err) {
    const entry = pendingExt.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      pendingExt.delete(id);
    }
    throw new Error(`Failed to send to extension: ${err}`);
  }
  return await resultPromise;
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isValidBearer(auth: string): boolean {
  return safeEqual(auth, `Bearer ${LOCAL_TOKEN}`);
}

function rejectAllPendingExt(reason: string) {
  for (const [id, p] of pendingExt) {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
    pendingExt.delete(id);
  }
}

function allowedExtensionsPath(): string {
  return join(getConfigDir(), "allowed-extensions.json");
}

function readAllowedExtensions(): string[] {
  try {
    const p = allowedExtensionsPath();
    if (!existsSync(p)) return [];
    const parsed = JSON.parse(readFileSync(p, "utf8"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function pinAllowedExtension(origin: string) {
  const p = allowedExtensionsPath();
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify([origin], null, 2) + "\n", { mode: 0o600 });
}

function isAllowedWsRequest(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin") || "";
  const queryToken = url.searchParams.get("token") || "";
  if (queryToken && safeEqual(queryToken, LOCAL_TOKEN)) return true;
  if (origin.startsWith("chrome-extension://")) {
    const allowlist = readAllowedExtensions();
    if (allowlist.length === 0) {
      pinAllowedExtension(origin);
      return true;
    }
    if (!allowlist.includes(origin)) return false;
    if (extWs !== null && extOrigin && extOrigin !== origin) return false;
    return true;
  }
  return false;
}

Bun.serve<{ origin: string }>({
  hostname: "127.0.0.1",
  port: PORT,
  fetch(req, server) {
    const url = new URL(req.url);

    if (url.pathname === "/ext") {
      if (!isAllowedWsRequest(req, url)) {
        return new Response("Forbidden: invalid origin or missing token", { status: 403 });
      }
      const origin = req.headers.get("origin") || "";
      if (server.upgrade(req, { data: { origin } })) return;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return jsonResp({
        ok: true,
        version: "3.0.0",
        extensionConnected: extWs !== null,
        desktopEngineReady: existsSync(DESKTOP_BIN),
        recordingMacro: recordingName,
        cachedActions: countActionCache(),
        pid: process.pid,
        port: PORT,
      });
    }

    if (req.method === "POST" && url.pathname === "/rpc") {
      const auth = req.headers.get("authorization") || "";
      if (!isValidBearer(auth)) {
        return jsonResp({ ok: false, error: "Unauthorized: invalid or missing Bearer token" }, 401);
      }
      return handleRpc(req);
    }

    return jsonResp({ ok: false, error: "Not found" }, 404);
  },
  websocket: {
    open(ws) {
      if (extWs && extWs !== ws) {
        try { extWs.close(); } catch {}
      }
      extWs = ws;
      extOrigin = ws.data?.origin || "";
    },
    message(ws, message) {
      if (ws !== extWs) return;
      const text = typeof message === "string" ? message : new TextDecoder().decode(message);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (msg.type === "ping") {
        try { ws.send(JSON.stringify({ type: "pong" })); } catch {}
        return;
      }
      const id = msg.id != null ? String(msg.id) : "";
      if (!id || !pendingExt.has(id)) return;
      const entry = pendingExt.get(id)!;
      pendingExt.delete(id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(String(msg.error || "Extension RPC error")));
    },
    close(ws) {
      if (ws === extWs) {
        extWs = null;
        extOrigin = "";
        rejectAllPendingExt(t("extDisconnected"));
      }
    },
  },
});

async function executeAnyMethod(method: string, params: Record<string, unknown>, timeoutMs: number) {
  if (method.startsWith("desktop.")) {
    const action = method.slice("desktop.".length);
    if (action === "act") {
      return await semanticDesktopAct((a) => callDesktop(a, timeoutMs), params);
    }
    return await callDesktop({ ...params, action }, timeoutMs);
  }
  if (!extWs) {
    throw new Error(t("extNotConnected", { dir: EXTENSION_DIR }));
  }
  if (method === "act") {
    return await semanticAct((m, p) => callExt(m, p, timeoutMs), params as unknown as SemanticActParams);
  }
  return await callExt(method, params, timeoutMs);
}

async function handleRpc(req: Request): Promise<Response> {
  let body: { method?: string; params?: Record<string, unknown>; timeoutMs?: number };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResp({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const method = body?.method;
  if (!method) return jsonResp({ ok: false, error: "Missing 'method'" }, 400);
  const params = body.params || {};
  const timeoutMs = Math.max(1000, Math.min(60000, Number(body.timeoutMs || 25000)));

  try {
    if (method === "cache_clear") {
      return jsonResp({ ok: true, result: { cleared: clearActionCache() } });
    }

    if (method === "macro_start") {
      const name = String(params.name || "").trim();
      if (!name) throw new Error("'name' is required for macro_start");
      recordingName = name;
      recordedSteps = [];
      return jsonResp({ ok: true, result: { recording: recordingName } });
    }

    if (method === "macro_stop") {
      if (!recordingName) throw new Error("No macro recording in progress");
      const rec = saveMacro(recordingName, recordedSteps);
      const finishedName = recordingName;
      recordingName = null;
      recordedSteps = [];
      return jsonResp({ ok: true, result: { saved: finishedName, stepCount: rec.steps.length } });
    }

    if (method === "macro_list") {
      return jsonResp({ ok: true, result: { macros: listMacros() } });
    }

    if (method === "macro_replay") {
      const name = String(params.name || "").trim();
      if (!name) throw new Error("'name' is required for macro_replay");
      const rec = getMacro(name);
      if (!rec) throw new Error(`Macro not found: ${name}`);
      const results = [];
      const deadline = Date.now() + timeoutMs;
      for (let i = 0; i < rec.steps.length; i++) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error(`Macro '${name}' timed out at step ${i + 1}`);
        const step = rec.steps[i];
        const stepParams = { ...step.params };
        if (typeof params.tabId === "number" && !step.method.startsWith("desktop.")) {
          stepParams.tabId = params.tabId;
        }
        const r = await executeAnyMethod(step.method, stepParams, Math.max(1000, remaining));
        results.push({ step: i + 1, method: step.method, result: r });
      }
      return jsonResp({ ok: true, result: { replayed: name, steps: results } });
    }

    const result = await executeAnyMethod(method, params, timeoutMs);
    if (recordingName && RECORDABLE_METHODS.has(method)) {
      const { tabId: _omitTabId, ...rest } = params;
      recordedSteps.push({ method, params: rest });
    }
    return jsonResp({ ok: true, result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isClientErr = /is required|Macro not found|No macro recording|Unsupported|must be a non-empty/i.test(msg);
    return jsonResp({ ok: false, error: msg }, isClientErr ? 400 : 500);
  }
}
