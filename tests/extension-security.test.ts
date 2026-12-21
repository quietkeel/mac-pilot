import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { PROJECT_ROOT } from "../packages/core/protocol.ts";

function loadBackgroundHarness(initialStorage: Record<string, unknown> = {}) {
  const src = readFileSync(join(PROJECT_ROOT, "packages/chrome-extension/background.js"), "utf8");
  const evalCalls: string[] = [];
  let attachCount = 0;

  const sandbox: any = {
    URL,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    JSON,
    Error,
    Promise,
    Date,
    Math,
    console,
    setTimeout,
    clearTimeout,
    WebSocket: class MockWS {
      static OPEN = 1;
      readyState = 0;
      close() {}
      send() {}
    },
    chrome: {
      storage: {
        local: {
          get: async () => initialStorage,
          set: async () => {},
        },
      },
      alarms: { create: () => {}, onAlarm: { addListener: () => {} } },
      action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {} },
      tabs: {
        query: async () => [{ id: 1, active: true, url: "https://example.com", title: "Example" }],
        get: async (id: number) => ({ id, active: true, url: "https://example.com", title: "Example" }),
        update: async () => ({}),
        remove: async () => {},
        onRemoved: { addListener: () => {} },
      },
      debugger: {
        attach: async () => { attachCount++; },
        sendCommand: async (_target: any, method: string, params: any) => {
          if (method === "Runtime.evaluate") {
            evalCalls.push(String(params.expression || ""));
            return { result: { value: false } };
          }
          if (method === "Page.captureScreenshot") {
            return { data: "AAAA" };
          }
          return {};
        },
        onDetach: { addListener: () => {} },
        onEvent: { addListener: () => {} },
      },
      runtime: { onMessage: { addListener: () => {} } },
      tabGroups: { query: async () => [] },
    },
  };

  vm.createContext(sandbox);
  // Prevent auto-connect loop in test
  const patched = src.replace(/\nensureConnected\(\);\s*$/, "\n");
  vm.runInContext(patched, sandbox);
  return { sandbox, evalCalls, getAttachCount: () => attachCount };
}

describe("Chrome Extension Security Invariants", () => {
  test("isBlockedUrl enforces domain boundaries and blocks file:// when privacyEnabled=true", () => {
    const { sandbox } = loadBackgroundHarness({ privacyEnabled: true });
    expect(sandbox.isBlockedUrl("https://evil-alipay.com")).toBe(false);
    expect(sandbox.isBlockedUrl("https://pay.alipay.com/checkout")).toContain("Blocked by privacy shield");
    expect(sandbox.isBlockedUrl("https://alipay.com")).toContain("Blocked by privacy shield");
    expect(sandbox.isBlockedUrl("file:///etc/passwd")).toContain("Blocked by privacy shield");
    expect(sandbox.isBlockedUrl("chrome://settings")).toContain("Protected browser");
  });

  test("dispatch blocks eval_js, storage, and navigate when globalPaused=true", async () => {
    const { sandbox } = loadBackgroundHarness({ privacyEnabled: true, globalPaused: true });
    await expect(sandbox.dispatch("eval_js", { tabId: 1, expression: "1+1" })).rejects.toThrow("Paused");
    await expect(sandbox.dispatch("storage", { tabId: 1, op: "get_cookies" })).rejects.toThrow("Paused");
    await expect(sandbox.dispatch("navigate", { tabId: 1, url: "https://example.org" })).rejects.toThrow("Paused");
    // list_tabs remains allowed
    const tabs = await sandbox.dispatch("list_tabs", {});
    expect(Array.isArray(tabs)).toBe(true);
  });

  test("handleGetDom masks password inputs and handleScreenshot ignores maskPasswords:false when privacyEnabled=true", async () => {
    const { sandbox, evalCalls } = loadBackgroundHarness({ privacyEnabled: true, globalPaused: false });
    await sandbox.dispatch("get_dom", { tabId: 1 });
    const domExpr = evalCalls.find((e) => e.includes("cssPath"));
    expect(domExpr).toBeDefined();
    expect(domExpr).toContain("isSensitiveInput");
    expect(domExpr).toContain("••••");

    evalCalls.length = 0;
    await sandbox.dispatch("screenshot", { tabId: 1, maskPasswords: false });
    expect(evalCalls.some((e) => e.includes("data-agy-orig-filter"))).toBe(true);
  });

  test("batch with snapshot_after=true returns snapshot and skips screenshot", async () => {
    const { sandbox } = loadBackgroundHarness({ privacyEnabled: true, globalPaused: false });
    const res = await sandbox.dispatch("batch", {
      tabId: 1,
      actions: [{ action: "wait", duration: 0.05 }],
      snapshot_after: true,
    });
    expect(res.steps.length).toBe(1);
    expect(typeof res.snapshot).toBe("string");
    expect(res.snapshot).toContain("tabId=1");
    expect(res.screenshot).toBeNull();
  });

  test("close_tab does not attach chrome.debugger", async () => {
    const { sandbox, getAttachCount } = loadBackgroundHarness({ privacyEnabled: true, globalPaused: false });
    const res = await sandbox.dispatch("close_tab", { tabId: 1 });
    expect(res.closed).toBe(1);
    expect(getAttachCount()).toBe(0);
  });
});
