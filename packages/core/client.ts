import { spawn } from "node:child_process";
import { DEFAULT_PORT, PROJECT_ROOT, type HealthResponse } from "./protocol.ts";
import { getOrCreateToken } from "./token.ts";

const DAEMON_ENTRY = `${PROJECT_ROOT}/packages/daemon/server.ts`;
const BUN_BIN = process.env.BUN_BIN || process.execPath || "bun";

export function getBridgeBase(port = DEFAULT_PORT): string {
  return `http://127.0.0.1:${port}`;
}

export async function getHealth(port = DEFAULT_PORT): Promise<HealthResponse | null> {
  try {
    const res = await fetch(`${getBridgeBase(port)}/health`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) return null;
    return (await res.json()) as HealthResponse;
  } catch {
    return null;
  }
}

export async function ensureDaemon(port = DEFAULT_PORT): Promise<HealthResponse> {
  const existing = await getHealth(port);
  if (existing?.ok) return existing;

  getOrCreateToken();
  const child = spawn(BUN_BIN, ["run", DAEMON_ENTRY], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, MAC_PILOT_PORT: String(port) },
  });
  child.unref();

  for (let i = 0; i < 30; i++) {
    await Bun.sleep(100);
    const h = await getHealth(port);
    if (h?.ok) return h;
  }
  throw new Error(`Failed to start mac-pilot daemon on ${getBridgeBase(port)}`);
}

export async function callDaemon<T = any>(
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 25000,
  port = DEFAULT_PORT
): Promise<T> {
  const token = getOrCreateToken();
  const url = `${getBridgeBase(port)}/rpc`;
  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ method, params, timeoutMs }),
    signal: AbortSignal.timeout(timeoutMs + 2000),
  };

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw err;
    }
    await ensureDaemon(port);
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs + 2000) });
  }

  const text = await res.text();
  let data: { ok?: boolean; result?: T; error?: string };
  try {
    data = JSON.parse(text) as { ok?: boolean; result?: T; error?: string };
  } catch {
    throw new Error(`Daemon HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Daemon HTTP ${res.status}`);
  }
  return data.result as T;
}
