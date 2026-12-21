#!/usr/bin/env bun
import { basename } from "node:path";
import { callDaemon, ensureDaemon } from "../core/client.ts";
import { runDoctor, runInit } from "./installer.ts";

function parseTarget(target: string): Record<string, unknown> {
  if (/^e\d+$/.test(target)) return { ref: target };
  if (/^\d+(\.\d+)?,\d+(\.\d+)?$/.test(target)) {
    const [x, y] = target.split(",").map(Number);
    return { coordinate: [x, y] };
  }
  return { selector: target };
}

function optTabId(arg?: string): number | undefined {
  if (arg !== undefined && /^\d+$/.test(arg)) return Number(arg);
  return undefined;
}

async function runChromeCli(args: string[]) {
  const snapAfter = args.includes("--snap");
  const cleanArgs = args.filter((a) => a !== "--snap");
  const cmd = cleanArgs[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log(`Usage: chrome-cli <command> [args] [--snap]
  status                               Check daemon & extension status
  tabs                                 List open tabs
  open <url>                           Open URL in background MacPilot tab group
  nav <tabId> <url>                    Navigate tab to URL
  act <tabId> <target> [click|type tx] Semantic action via AX tree
  snap [tabId]                         Get Accessibility tree with ref=eN
  shot [tabId] [outPath]               Save JPEG screenshot
  click <tabId> <ref|sel|x,y>          Click element or coordinate
  type <tabId> <ref|sel> <text>        Type text (--clear to clear first)
  key <tabId> <combo>                  Send key (e.g. Enter, cmd+a)
  scroll <tabId> <dir> [amount]        Scroll up/down/left/right
  console [tabId]                      Read console messages
  network [tabId]                      Read network requests
  body <tabId> <requestId>             Read network response body
  viewport <tabId> <w> <h> [--mobile|--reset]
  macro <start|stop|list|replay> [name] [tabId]
  cache-clear                          Clear semantic action cache
  dialog <tabId> [accept|dismiss] [promptText]
  upload <tabId> <ref|sel> <file...>
  close <tabId>                        Close tab
  close-group                          Close all tabs in MacPilot group
  rpc <method> [jsonParams]            Raw RPC
  (Tip: pass --snap on open/nav/act/click/type/key/scroll to return the updated AX tree in one call)`);
    return;
  }

  let resObj: any = null;
  switch (cmd) {
    case "status":
      console.log(JSON.stringify(await ensureDaemon()));
      break;
    case "tabs":
      console.log(JSON.stringify(await callDaemon("list_tabs"), null, 2));
      break;
    case "open": {
      if (!cleanArgs[1]) throw new Error("Missing <url>");
      resObj = await callDaemon("open_tab", { url: cleanArgs[1] });
      console.log(JSON.stringify(resObj));
      break;
    }
    case "nav": {
      const tabId = Number(cleanArgs[1]);
      if (!tabId || !cleanArgs[2]) throw new Error("Usage: chrome-cli nav <tabId> <url>");
      resObj = await callDaemon("navigate", { tabId, url: cleanArgs[2] });
      console.log(JSON.stringify(resObj));
      break;
    }
    case "act": {
      const tabId = Number(cleanArgs[1]);
      const target = cleanArgs[2];
      const op = cleanArgs[3] || "click";
      const text = cleanArgs.slice(4).join(" ");
      if (!tabId || !target) throw new Error("Usage: chrome-cli act <tabId> <target> [click|type|find] [text]");
      const params: Record<string, unknown> = { tabId, target, operation: op };
      if (text) params.text = text;
      resObj = await callDaemon("act", params);
      console.log(JSON.stringify(resObj, null, 2));
      break;
    }
    case "snap": {
      const tabId = optTabId(args[1]);
      const res = await callDaemon<{ tree?: string }>("snapshot", tabId ? { tabId } : {});
      console.log(res.tree || JSON.stringify(res));
      break;
    }
    case "shot": {
      const tabId = optTabId(args[1]);
      const outPathArg = tabId ? args[2] : args[1];
      const res = await callDaemon<{ data: string; tabId: number; width: number; height: number; url: string }>(
        "screenshot",
        tabId ? { tabId } : {}
      );
      const outPath = outPathArg || `/tmp/chrome-shot-${res.tabId || "tab"}.jpg`;
      await Bun.write(outPath, Buffer.from(res.data, "base64"));
      console.log(JSON.stringify({ saved: outPath, tabId: res.tabId, viewport: `${res.width}x${res.height}`, url: res.url }));
      break;
    }
    case "click": {
      const tabId = Number(cleanArgs[1]);
      if (!tabId || !cleanArgs[2]) throw new Error("Usage: chrome-cli click <tabId> <ref|selector|x,y>");
      resObj = await callDaemon("click", { tabId, ...parseTarget(cleanArgs[2]) });
      console.log(JSON.stringify(resObj));
      break;
    }
    case "type": {
      const clear = cleanArgs.includes("--clear");
      const clean = cleanArgs.filter((a) => a !== "--clear");
      const tabId = Number(clean[1]);
      const target = clean[2];
      const text = clean.slice(3).join(" ");
      if (!tabId || !target || !text) throw new Error("Usage: chrome-cli type [--clear] <tabId> <ref|selector> <text>");
      resObj = await callDaemon("type", { tabId, ...parseTarget(target), text, clear });
      console.log(JSON.stringify(resObj));
      break;
    }
    case "key": {
      const tabId = Number(cleanArgs[1]);
      if (!tabId || !cleanArgs[2]) throw new Error("Usage: chrome-cli key <tabId> <combo>");
      resObj = await callDaemon("key", { tabId, text: cleanArgs[2] });
      console.log(JSON.stringify(resObj));
      break;
    }
    case "scroll": {
      const tabId = Number(cleanArgs[1]);
      if (!tabId) throw new Error("Usage: chrome-cli scroll <tabId> <up|down|left|right> [amount]");
      resObj = await callDaemon("scroll", {
        tabId,
        direction: cleanArgs[2] || "down",
        amount: Number(cleanArgs[3] || 400),
      });
      console.log(JSON.stringify(resObj));
      break;
    }
    case "console": {
      const tabId = optTabId(args[1]);
      console.log(JSON.stringify(await callDaemon("read_console", tabId ? { tabId } : {}), null, 2));
      break;
    }
    case "network": {
      const tabId = optTabId(args[1]);
      console.log(JSON.stringify(await callDaemon("read_network", tabId ? { tabId } : {}), null, 2));
      break;
    }
    case "body": {
      const tabId = Number(args[1]);
      const requestId = args[2];
      if (!tabId || !requestId) throw new Error("Usage: chrome-cli body <tabId> <requestId>");
      console.log(JSON.stringify(await callDaemon("read_network_body", { tabId, requestId }), null, 2));
      break;
    }
    case "viewport": {
      const tabId = Number(args[1]);
      if (!tabId) throw new Error("Usage: chrome-cli viewport <tabId> <w> <h> [--mobile|--reset]");
      if (args.includes("--reset")) {
        console.log(JSON.stringify(await callDaemon("emulate_viewport", { tabId, reset: true })));
      } else {
        const width = Number(args[2] || 390);
        const height = Number(args[3] || 844);
        const mobile = args.includes("--mobile");
        console.log(JSON.stringify(await callDaemon("emulate_viewport", { tabId, width, height, mobile })));
      }
      break;
    }
    case "macro": {
      const sub = args[1];
      if (sub === "start") {
        console.log(JSON.stringify(await callDaemon("macro_start", { name: args[2] })));
      } else if (sub === "stop") {
        console.log(JSON.stringify(await callDaemon("macro_stop", {})));
      } else if (sub === "list") {
        console.log(JSON.stringify(await callDaemon("macro_list", {}), null, 2));
      } else if (sub === "replay") {
        const p: Record<string, unknown> = { name: args[2] };
        if (args[3] && /^\d+$/.test(args[3])) p.tabId = Number(args[3]);
        console.log(JSON.stringify(await callDaemon("macro_replay", p), null, 2));
      } else {
        throw new Error("Usage: chrome-cli macro <start|stop|list|replay> [name] [tabId]");
      }
      break;
    }
    case "cache-clear": {
      console.log(JSON.stringify(await callDaemon("cache_clear", {})));
      break;
    }
    case "dialog": {
      const tabId = Number(args[1]);
      if (!tabId) throw new Error("Usage: chrome-cli dialog <tabId> [accept|dismiss] [promptText]");
      console.log(
        JSON.stringify(
          await callDaemon("handle_dialog", { tabId, accept: args[2] !== "dismiss", promptText: args[3] })
        )
      );
      break;
    }
    case "upload": {
      const tabId = Number(args[1]);
      const target = args[2];
      const files = args.slice(3);
      if (!tabId || !target || !files.length) throw new Error("Usage: chrome-cli upload <tabId> <ref|selector> <file...>");
      console.log(JSON.stringify(await callDaemon("upload_file", { tabId, ...parseTarget(target), files })));
      break;
    }
    case "close": {
      const tabId = Number(args[1]);
      if (!tabId) throw new Error("Usage: chrome-cli close <tabId>");
      console.log(JSON.stringify(await callDaemon("close_tab", { tabId })));
      break;
    }
    case "close-group":
      console.log(JSON.stringify(await callDaemon("close_group")));
      break;
    case "rpc": {
      const method = args[1];
      if (!method) throw new Error("Usage: chrome-cli rpc <method> [jsonParams]");
      const params = args[2] ? JSON.parse(args[2]) : {};
      console.log(JSON.stringify(await callDaemon(method, params, 45000), null, 2));
      break;
    }
    default:
      throw new Error(`Unknown chrome-cli command: ${cmd}`);
  }

  if (snapAfter && typeof resObj?.tabId === "number") {
    await Bun.sleep(80);
    const snap = await callDaemon<{ tree?: string }>("snapshot", { tabId: resObj.tabId });
    if (snap.tree) console.log(snap.tree);
  }
}

async function runDesktopCli(args: string[]) {
  const cmd = args[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log(`Usage: computer-cli <command> [args]
  windows [app]                      List visible macOS windows
  snap [app]                         Get AXUIElement tree with ref=dN
  act <app> <target> [op] [text]     Semantic click/type/find via AX tree
  click-ref <ref>                    Background AXPress on ref=dN
  type-ref <ref> <text>              Background AXSetValue on ref=dN
  shot [outPath] [--app A|--window id] Save 1024px JPEG (full or single window)
  focus <AppName>                    Bring macOS app to front
  click <x,y>                        Left click (image coords, 1024x576)
  double <x,y>                       Double click
  right <x,y>                        Right click
  type <text>                        Paste text (supports CJK)
  key <combo>                        Send key combo (e.g. return, cmd+c)
  scroll <dir> [amount]              Scroll up/down/left/right
  pos                                Get current cursor position`);
    return;
  }

  switch (cmd) {
    case "windows": {
      const res = await callDaemon<{ windows?: unknown[]; text?: string }>("desktop.list_windows", args[1] ? { app: args[1] } : {});
      console.log(JSON.stringify(res.windows ?? res.text, null, 2));
      break;
    }
    case "snap": {
      const res = await callDaemon<{ tree?: string; text?: string }>("desktop.snapshot", args[1] ? { app: args[1] } : {});
      console.log(res.tree || res.text);
      break;
    }
    case "act": {
      const app = args[1];
      const target = args[2];
      const op = args[3] || "click";
      const text = args.slice(4).join(" ");
      if (!app || !target) throw new Error("Usage: computer-cli act <app> <target> [click|type|find] [text]");
      const p: Record<string, unknown> = { app, target, operation: op };
      if (text) p.text = text;
      console.log(JSON.stringify(await callDaemon("desktop.act", p), null, 2));
      break;
    }
    case "click-ref": {
      if (!args[1]) throw new Error("Usage: computer-cli click-ref <ref>");
      console.log(JSON.stringify(await callDaemon("desktop.click_ref", { ref: args[1] })));
      break;
    }
    case "type-ref": {
      if (!args[1] || !args[2]) throw new Error("Usage: computer-cli type-ref <ref> <text>");
      console.log(JSON.stringify(await callDaemon("desktop.type_ref", { ref: args[1], text: args.slice(2).join(" ") })));
      break;
    }
    case "shot": {
      let outPath = "/tmp/computer-shot.jpg";
      const params: Record<string, unknown> = {};
      for (let i = 1; i < args.length; i++) {
        if (args[i] === "--app" && args[i + 1]) {
          params.app = args[++i];
        } else if (args[i] === "--window" && args[i + 1]) {
          params.window_id = Number(args[++i]);
        } else if (!args[i].startsWith("--")) {
          outPath = args[i];
        }
      }
      const res = await callDaemon<{ text?: string; image?: { data: string; meta?: string } }>("desktop.screenshot", params);
      if (res.image?.data) {
        await Bun.write(outPath, Buffer.from(res.image.data, "base64"));
      }
      console.log(JSON.stringify({ saved: outPath, info: res.text || res.image?.meta || "" }));
      break;
    }
    case "pos": {
      const res = await callDaemon<{ text?: string }>("desktop.cursor_position", {});
      console.log(res.text);
      break;
    }
    case "focus": {
      if (!args[1]) throw new Error("Usage: computer-cli focus <AppName>");
      const res = await callDaemon<{ text?: string }>("desktop.focus_app", {
        app: args.slice(1).join(" "),
        screenshot_after: false,
      });
      console.log(res.text);
      break;
    }
    case "click":
    case "double":
    case "right": {
      if (!args[1] || !args[1].includes(",")) throw new Error(`Usage: computer-cli ${cmd} <x,y>`);
      const [x, y] = args[1].split(",", 2).map(Number);
      const action = cmd === "double" ? "double_click" : cmd === "right" ? "right_click" : "left_click";
      const res = await callDaemon<{ text?: string }>(`desktop.${action}`, {
        coordinate: [x, y],
        screenshot_after: false,
      });
      console.log(res.text);
      break;
    }
    case "type": {
      if (!args[1]) throw new Error("Usage: computer-cli type <text>");
      const res = await callDaemon<{ text?: string }>("desktop.type", {
        text: args.slice(1).join(" "),
        screenshot_after: false,
      });
      console.log(res.text);
      break;
    }
    case "key": {
      if (!args[1]) throw new Error("Usage: computer-cli key <combo>");
      const res = await callDaemon<{ text?: string }>("desktop.key", {
        text: args[1],
        screenshot_after: false,
      });
      console.log(res.text);
      break;
    }
    case "scroll": {
      const res = await callDaemon<{ text?: string }>("desktop.scroll", {
        scroll_direction: args[1] || "down",
        scroll_amount: Number(args[2] || 5),
        screenshot_after: false,
      });
      console.log(res.text);
      break;
    }
    default:
      throw new Error(`Unknown computer-cli command: ${cmd}`);
  }
}

async function main() {
  const invoker = basename(process.argv[1] || "mac-pilot");
  const args = process.argv.slice(2);

  if (invoker === "chrome-cli") {
    await runChromeCli(args);
    return;
  }
  if (invoker === "computer-cli") {
    await runDesktopCli(args);
    return;
  }

  const sub = args[0];
  if (sub === "init") {
    const clientFlagIdx = args.indexOf("--client");
    const client = clientFlagIdx >= 0 ? args[clientFlagIdx + 1] || "auto" : "auto";
    const force = args.includes("--force");
    const dryRun = args.includes("--dry-run");
    await runInit({ client, force, dryRun });
  } else if (sub === "doctor") {
    await runDoctor();
  } else if (sub === "daemon") {
    await import("../daemon/server.ts");
  } else if (sub === "chrome") {
    await runChromeCli(args.slice(1));
  } else if (sub === "desktop") {
    await runDesktopCli(args.slice(1));
  } else {
    console.log(`mac-pilot CLI
Usage:
  mac-pilot init [--client auto|agy|gemini|cursor|claude|codex|copilot|pi|opencode|grok|kimi|goose|qwen|minimax-code|claude-desktop|windsurf|all] [--force] [--dry-run]
  mac-pilot doctor
  mac-pilot daemon
  mac-pilot chrome <subcommand>
  mac-pilot desktop <subcommand>`);
  }
}

main().catch((err) => {
  console.error("Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
