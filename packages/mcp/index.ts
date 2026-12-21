#!/usr/bin/env bun
import * as readline from "node:readline";
import { callDaemon, ensureDaemon } from "../core/client.ts";
import { CHROME_TOOL_DEF, COMPUTER_TOOL_DEF, MCP_INSTRUCTIONS } from "./schemas.ts";

const modeArg = process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] || "all";

function getTools() {
  if (modeArg === "chrome") return [CHROME_TOOL_DEF];
  if (modeArg === "computer") return [COMPUTER_TOOL_DEF];
  return [CHROME_TOOL_DEF, COMPUTER_TOOL_DEF];
}

function formatScreenshotContent(shot: {
  data: string;
  mimeType: string;
  tabId: number;
  width: number;
  height: number;
  title: string;
  url: string;
}) {
  return [
    { type: "image", data: shot.data, mimeType: shot.mimeType || "image/jpeg" },
    {
      type: "text",
      text: `tabId=${shot.tabId} viewport=${shot.width}x${shot.height} title=${JSON.stringify(shot.title)} url=${shot.url}`,
    },
  ];
}

async function handleChrome(args: Record<string, unknown>) {
  const action = String(args.action || "");
  if (!action) throw new Error("'action' is required");

  if (action === "status") {
    return [{ type: "text", text: JSON.stringify(await ensureDaemon()) }];
  }

  if (action === "snapshot") {
    const res = await callDaemon<{ tree?: string }>("snapshot", args);
    return [{ type: "text", text: res.tree || JSON.stringify(res) }];
  }

  if (action === "screenshot") {
    const shot = await callDaemon<Parameters<typeof formatScreenshotContent>[0]>("screenshot", args);
    return formatScreenshotContent(shot);
  }

  if (action === "batch") {
    const res = await callDaemon<{
      tabId?: number;
      steps?: unknown[];
      snapshot?: string | null;
      screenshot?: Parameters<typeof formatScreenshotContent>[0] | null;
    }>("batch", args, 45000);
    const content: Array<Record<string, unknown>> = [
      { type: "text", text: JSON.stringify({ tabId: res.tabId, steps: res.steps }) },
    ];
    if (res.snapshot) {
      content.push({ type: "text", text: res.snapshot });
    }
    if (res.screenshot?.data) {
      content.push(...formatScreenshotContent(res.screenshot));
    }
    return content;
  }

  const result = await callDaemon<Record<string, unknown>>(action, args);
  const snapshotStr = typeof result?.snapshot === "string" ? result.snapshot : null;
  if (snapshotStr) delete result.snapshot;
  const content: Array<Record<string, unknown>> = [{ type: "text", text: JSON.stringify(result) }];
  if (snapshotStr) {
    content.push({ type: "text", text: snapshotStr });
  }

  const interactive = new Set(["click", "type", "key", "scroll", "navigate", "open_tab", "act"]);
  const wantSnap = args.snapshot_after === true && !snapshotStr;
  const wantShot = args.screenshot_after !== undefined ? Boolean(args.screenshot_after) : false;
  if (interactive.has(action) && (wantSnap || wantShot) && typeof result?.tabId === "number") {
    await Bun.sleep(80);
    if (wantSnap) {
      const snap = await callDaemon<{ tree?: string }>("snapshot", {
        tabId: result.tabId,
        maxNodes: args.maxNodes,
      });
      if (snap.tree) content.push({ type: "text", text: snap.tree });
    }
    if (wantShot) {
      const shot = await callDaemon<Parameters<typeof formatScreenshotContent>[0]>("screenshot", {
        tabId: result.tabId,
        quality: args.quality ?? 50,
      });
      content.push(...formatScreenshotContent(shot));
    }
  }
  return content;
}

async function handleComputer(args: Record<string, unknown>) {
  const action = String(args.action || "");
  if (!action) throw new Error("'action' is required");
  const res = await callDaemon<{
    text?: string;
    snapshot?: string;
    image?: { data: string; mimeType?: string; meta?: string };
    [k: string]: unknown;
  }>(`desktop.${action}`, args, 30000);

  const content: Array<Record<string, unknown>> = [];
  if (res.image?.data) {
    content.push({ type: "image", data: res.image.data, mimeType: res.image.mimeType || "image/jpeg" });
  }
  const textOut = res.text || res.image?.meta || JSON.stringify(res);
  content.push({ type: "text", text: textOut });
  return content;
}

function reply(id: unknown, result?: unknown, error?: { code: number; message: string }) {
  const msg: Record<string, unknown> = { jsonrpc: "2.0", id };
  if (error) msg.error = error;
  else msg.result = result;
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: { id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const id = req.id;
  if (id === undefined || id === null) return;

  const method = req.method || "";
  const params = req.params || {};

  try {
    if (method === "initialize") {
      reply(id, {
        protocolVersion: String(params.protocolVersion || "2024-11-05"),
        capabilities: { tools: {} },
        serverInfo: { name: "mac-pilot", version: "3.0.0" },
        instructions: MCP_INSTRUCTIONS,
      });
    } else if (method === "ping") {
      reply(id, {});
    } else if (method === "tools/list") {
      reply(id, { tools: getTools() });
    } else if (method === "tools/call") {
      const name = String(params.name || "");
      const args = (params.arguments || {}) as Record<string, unknown>;
      if ((modeArg === "chrome" && name === "computer") || (modeArg === "computer" && name === "chrome")) {
        reply(id, {
          content: [{ type: "text", text: `Tool '${name}' is disabled in --mode=${modeArg}` }],
          isError: true,
        });
      } else if (name === "chrome") {
        reply(id, { content: await handleChrome(args), isError: false });
      } else if (name === "computer") {
        reply(id, { content: await handleComputer(args), isError: false });
      } else {
        reply(id, { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true });
      }
    } else {
      reply(id, undefined, { code: -32601, message: `Method not found: ${method}` });
    }
  } catch (err) {
    if (method === "tools/call") {
      reply(id, {
        content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      });
    } else {
      reply(id, undefined, { code: -32603, message: err instanceof Error ? err.message : String(err) });
    }
  }
});
