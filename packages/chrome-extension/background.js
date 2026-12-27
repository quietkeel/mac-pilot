const NATIVE_HOST_NAME = "com.mac_pilot.chrome_bridge";
const BRIDGE_WS = "ws://127.0.0.1:19222/ext";
const attachedTabs = new Set();
const tabStates = new Map();

function t(key, fallback) {
  try {
    return (typeof chrome !== "undefined" && chrome.i18n?.getMessage?.(key)) || fallback;
  } catch {
    return fallback;
  }
}

const DEFAULT_BLOCKED_DOMAINS = [
  "*alipay.com",
  "*icbc.com.cn",
  "*cmbchina.com",
  "*bankofamerica.com",
  "*chase.com",
  "*1password.com",
  "*bitwarden.com",
];

let privacyConfig = {
  privacyEnabled: true,
  globalPaused: false,
  blockedDomains: [...DEFAULT_BLOCKED_DOMAINS],
};

async function loadPrivacyConfig() {
  try {
    const stored = await chrome.storage.local.get(["privacyEnabled", "globalPaused", "blockedDomains"]);
    if (typeof stored.privacyEnabled === "boolean") privacyConfig.privacyEnabled = stored.privacyEnabled;
    if (typeof stored.globalPaused === "boolean") privacyConfig.globalPaused = stored.globalPaused;
    if (Array.isArray(stored.blockedDomains)) privacyConfig.blockedDomains = stored.blockedDomains;
  } catch {}
  updateToolbarBadge();
}

async function savePrivacyConfig(patch) {
  Object.assign(privacyConfig, patch);
  try {
    await chrome.storage.local.set(patch);
  } catch {}
  updateToolbarBadge();
}

const privacyReady = loadPrivacyConfig();

let nativePort = null;
let bridgeConnected = false;
let nativeHostMissing = false;
let nativeHostFailures = 0;
let lastNativeError = "";
let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let wsBackoffMs = 2000;

function isBridgeConnected() {
  return Boolean((nativePort && bridgeConnected) || (ws && ws.readyState === WebSocket.OPEN));
}

const DEFAULT_ICON_PATHS = {
  16: "icons/icon16.png",
  32: "icons/icon32.png",
  128: "icons/icon128.png",
};
let cachedIconBitmap = null;
let cachedIconPromise = null;
const dotImageDataCache = new Map();
let lastBadgeState = "";

async function getDotImageData(dotColor) {
  if (dotImageDataCache.has(dotColor)) return dotImageDataCache.get(dotColor);
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined" || !chrome.runtime?.getURL) {
    return null;
  }
  if (!cachedIconBitmap) {
    if (!cachedIconPromise) {
      cachedIconPromise = fetch(chrome.runtime.getURL("icons/icon32.png"))
        .then((res) => res.blob())
        .then((blob) => createImageBitmap(blob))
        .then((bmp) => {
          cachedIconBitmap = bmp;
          return bmp;
        })
        .catch((err) => {
          cachedIconPromise = null;
          throw err;
        });
    }
    await cachedIconPromise;
  }
  const canvas = new OffscreenCanvas(32, 32);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(cachedIconBitmap, 0, 0, 32, 32);
  // Crisp 7px status dot in bottom-right corner with subtle dark ring
  ctx.beginPath();
  ctx.arc(26, 26, 5, 0, Math.PI * 2);
  ctx.fillStyle = "#18181b";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(26, 26, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = dotColor;
  ctx.fill();
  const imgData = ctx.getImageData(0, 0, 32, 32);
  dotImageDataCache.set(dotColor, imgData);
  return imgData;
}

function updateToolbarBadge() {
  try {
    const state = !isBridgeConnected() ? "disconnected" : privacyConfig.globalPaused ? "paused" : "connected";
    if (state === lastBadgeState) return;
    lastBadgeState = state;
    chrome.action.setBadgeText({ text: "" });

    if (state === "connected") {
      chrome.action.setIcon({ path: DEFAULT_ICON_PATHS });
      return;
    }

    const dotColor = state === "paused" ? "#f59e0b" : "#ef4444";
    void getDotImageData(dotColor)
      .then((imgData) => {
        if (lastBadgeState !== state) return;
        if (imgData) {
          chrome.action.setIcon({ imageData: { 32: imgData } });
        } else {
          chrome.action.setBadgeText({ text: " " });
          chrome.action.setBadgeBackgroundColor({ color: dotColor });
        }
      })
      .catch(() => {
        if (lastBadgeState === state) lastBadgeState = "";
      });
  } catch {}
}

function getTabState(tabId) {
  let st = tabStates.get(tabId);
  if (!st) {
    st = {
      refs: new Map(),
      console: [],
      network: [],
      networkById: new Map(),
      childSessions: new Map(),
      dialog: null,
    };
    tabStates.set(tabId, st);
  }
  return st;
}

function pushRing(arr, item, limit = 100) {
  arr.push(item);
  if (arr.length > limit) arr.shift();
}

function isBlockedUrl(urlStr) {
  if (!urlStr) return false;
  const low = String(urlStr).toLowerCase();
  if (low.startsWith("chrome://") || low.startsWith("chrome-extension://") || low.startsWith("devtools://")) {
    return "Protected browser internal page";
  }
  if (!privacyConfig.privacyEnabled) return false;
  if (low.startsWith("file://")) {
    return "Blocked by privacy shield (local file://)";
  }
  let host = "";
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return false;
  }
  for (const pat of privacyConfig.blockedDomains) {
    const p = String(pat).trim().toLowerCase();
    if (!p) continue;
    if (p.startsWith("*")) {
      const base = p.replace(/^\*\.?/, "");
      if (base && (host === base || host.endsWith("." + base))) {
        return `Blocked by privacy shield (${pat})`;
      }
    } else if (host === p) {
      return `Blocked by privacy shield (${pat})`;
    }
  }
  return false;
}

async function assertUrlAllowed(urlStr) {
  await privacyReady;
  const reason = isBlockedUrl(urlStr);
  if (reason) throw new Error(reason);
}

async function assertTabAllowed(tabId) {
  try {
    const t = await chrome.tabs.get(tabId);
    if (t?.url) await assertUrlAllowed(t.url);
  } catch (err) {
    if (err instanceof Error && err.message.includes("privacy shield")) throw err;
    if (err instanceof Error && err.message.includes("Protected browser")) throw err;
  }
}

// Keep MV3 service worker alive
chrome.alarms.create("agy-keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(() => {
  ensureConnected();
});

chrome.debugger.onDetach.addListener((source) => {
  if (source && typeof source.tabId === "number") {
    attachedTabs.delete(source.tabId);
    tabStates.delete(source.tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
  tabStates.delete(tabId);
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source?.tabId;
  if (typeof tabId !== "number") return;
  const st = getTabState(tabId);

  if (method === "Target.attachedToTarget") {
    if (params.sessionId && params.targetInfo?.type === "iframe") {
      st.childSessions.set(params.sessionId, params.targetInfo.url || "iframe");
      chrome.debugger.sendCommand({ tabId, sessionId: params.sessionId }, "Accessibility.enable").catch(() => {});
      chrome.debugger.sendCommand({ tabId, sessionId: params.sessionId }, "DOM.enable").catch(() => {});
      chrome.debugger.sendCommand({ tabId, sessionId: params.sessionId }, "Runtime.enable").catch(() => {});
    }
  } else if (method === "Target.detachedFromTarget") {
    if (params.sessionId) st.childSessions.delete(params.sessionId);
  } else if (method === "Runtime.consoleAPICalled") {
    const text = (params.args || [])
      .map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type || ""))
      .join(" ")
      .slice(0, 500);
    pushRing(st.console, { level: params.type || "log", text, ts: Date.now() });
  } else if (method === "Runtime.exceptionThrown") {
    const ex = params.exceptionDetails || {};
    const msg = ex.exception?.description || ex.text || "Uncaught exception";
    pushRing(st.console, { level: "error", text: String(msg).slice(0, 500), ts: Date.now() });
  } else if (method === "Network.requestWillBeSent") {
    const rec = {
      requestId: params.requestId,
      method: params.request?.method || "GET",
      url: String(params.request?.url || "").slice(0, 300),
      type: params.type || "Other",
      status: null,
      statusText: "",
      error: null,
      startMs: Date.now(),
      durationMs: null,
    };
    st.networkById.set(params.requestId, rec);
    pushRing(st.network, rec);
    if (st.networkById.size > 150) {
      const oldestKey = st.networkById.keys().next().value;
      if (oldestKey) st.networkById.delete(oldestKey);
    }
  } else if (method === "Network.responseReceived") {
    const rec = st.networkById.get(params.requestId);
    if (rec) {
      rec.status = params.response?.status ?? null;
      rec.statusText = params.response?.statusText || "";
      rec.durationMs = Date.now() - rec.startMs;
    }
  } else if (method === "Network.loadingFailed") {
    const rec = st.networkById.get(params.requestId);
    if (rec) {
      rec.error = params.errorText || "Failed";
      rec.durationMs = Date.now() - rec.startMs;
    }
  } else if (method === "Page.javascriptDialogOpening") {
    st.dialog = {
      type: params.type || "alert",
      message: params.message || "",
      defaultPrompt: params.defaultPrompt || "",
    };
  } else if (method === "Page.javascriptDialogClosed") {
    st.dialog = null;
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const statusPayload = () => ({
    connected: isBridgeConnected(),
    transport: nativePort ? "native" : ws && ws.readyState === WebSocket.OPEN ? "ws" : "none",
    nativeHostMissing,
    lastNativeError,
    privacyEnabled: privacyConfig.privacyEnabled,
    globalPaused: privacyConfig.globalPaused,
    blockedDomains: privacyConfig.blockedDomains,
  });

  if (msg?.type === "get_status") {
    privacyReady.then(() => sendResponse(statusPayload()));
    return true;
  }
  if (msg?.type === "reconnect") {
    forceReconnect();
    sendResponse(statusPayload());
    return false;
  }
  if (msg?.type === "set_privacy") {
    savePrivacyConfig({ privacyEnabled: Boolean(msg.enabled) }).then(() => sendResponse(statusPayload()));
    return true;
  }
  if (msg?.type === "set_paused") {
    savePrivacyConfig({ globalPaused: Boolean(msg.paused) }).then(() => sendResponse(statusPayload()));
    return true;
  }
  if (msg?.type === "update_blocked_domains" && Array.isArray(msg.domains)) {
    savePrivacyConfig({ blockedDomains: msg.domains }).then(() => sendResponse(statusPayload()));
    return true;
  }
  return false;
});

function forceReconnect() {
  nativeHostMissing = false;
  nativeHostFailures = 0;
  wsBackoffMs = 2000;
  if (nativePort) {
    try {
      nativePort.postMessage({ type: "reconnect" });
      return;
    } catch {
      nativePort = null;
      bridgeConnected = false;
    }
  }
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }
  ensureConnected();
}

function scheduleReconnect(delayMs = 2000) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureConnected();
  }, delayMs);
}

function sendToBridge(payload) {
  if (nativePort) {
    try {
      nativePort.postMessage(payload);
      return;
    } catch {}
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {}
  }
}

async function handleBridgeRequest(req) {
  if (!req || typeof req !== "object") return;
  if (req.type === "bridge_status") {
    bridgeConnected = Boolean(req.connected);
    updateToolbarBadge();
    return;
  }
  if (req.type === "pong" || !req.id) return;

  try {
    const result = await dispatch(req.method, req.params || {});
    sendToBridge({ id: req.id, ok: true, result });
  } catch (err) {
    sendToBridge({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function connectNativeHost() {
  if (nativePort) return true;
  if (typeof chrome?.runtime?.connectNative !== "function") return false;
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    nativePort = port;
    bridgeConnected = false;
    updateToolbarBadge();

    port.onMessage.addListener((msg) => {
      nativeHostFailures = 0;
      void handleBridgeRequest(msg);
    });

    port.onDisconnect.addListener(() => {
      const errMsg = chrome.runtime?.lastError?.message || "";
      lastNativeError = errMsg;
      if (nativePort === port) {
        nativePort = null;
        bridgeConnected = false;
        updateToolbarBadge();
      }
      nativeHostFailures++;
      if (/not found|forbidden|specified native messaging host/i.test(errMsg) || nativeHostFailures >= 2) {
        nativeHostMissing = true;
        // Native host unavailable or exited repeatedly: fall back to WebSocket with backoff
        scheduleReconnect(500);
      } else {
        nativeHostMissing = false;
        scheduleReconnect(1000);
      }
    });
    return true;
  } catch {
    nativePort = null;
    return false;
  }
}

function ensureWsConnected() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  try {
    ws = new WebSocket(BRIDGE_WS);
  } catch {
    ws = null;
    updateToolbarBadge();
    const delay = wsBackoffMs;
    wsBackoffMs = Math.min(30000, wsBackoffMs * 2);
    scheduleReconnect(delay);
    return;
  }

  ws.onopen = () => {
    wsBackoffMs = 2000;
    updateToolbarBadge();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: "ping" })); } catch {}
      }
    }, 20000);
  };

  ws.onmessage = (event) => {
    let req;
    try {
      req = JSON.parse(String(event.data));
    } catch {
      return;
    }
    void handleBridgeRequest(req);
  };

  ws.onclose = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    ws = null;
    updateToolbarBadge();
    const delay = wsBackoffMs;
    wsBackoffMs = Math.min(30000, wsBackoffMs * 2);
    scheduleReconnect(delay);
  };

  ws.onerror = () => {};
}

function ensureConnected() {
  if (nativePort) {
    if (!bridgeConnected) {
      try { nativePort.postMessage({ type: "ping" }); } catch {}
    }
    return;
  }
  if (!nativeHostMissing && connectNativeHost()) {
    return;
  }
  ensureWsConnected();
}

ensureConnected();

// ---------------------------------------------------------------------------
// Debugger & Tab helpers (never steal focus / never call bringToFront)
// ---------------------------------------------------------------------------
async function ensureAttached(tabId) {
  if (typeof tabId !== "number") throw new Error("tabId (number) is required");
  await assertTabAllowed(tabId);
  if (attachedTabs.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("Another debugger is already attached")) throw err;
  }
  attachedTabs.add(tabId);
  getTabState(tabId);

  for (const domain of ["Page.enable", "Runtime.enable", "Network.enable", "DOM.enable", "Accessibility.enable"]) {
    try { await chrome.debugger.sendCommand({ tabId }, domain); } catch {}
  }
  try {
    await chrome.debugger.sendCommand({ tabId }, "Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
  } catch {}
  try {
    await chrome.debugger.sendCommand({ tabId }, "Emulation.setFocusEmulationEnabled", { enabled: true });
  } catch {}
}

async function cdp(tabId, method, params = {}, sessionId = undefined) {
  await ensureAttached(tabId);
  const target = sessionId ? { tabId, sessionId } : { tabId };
  return await chrome.debugger.sendCommand(target, method, params);
}

async function evalTab(tabId, expression, sessionId = undefined) {
  const res = await cdp(
    tabId,
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId
  );
  if (res?.exceptionDetails) {
    const desc =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      "JS evaluation error";
    throw new Error(desc);
  }
  return res?.result?.value;
}

function waitForTabComplete(tabId, timeoutMs = 4000, expectNavigation = false) {
  return new Promise((resolve) => {
    let done = false;
    let poll = null;
    let sawLoading = !expectNavigation;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      if (poll) clearInterval(poll);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id !== tabId) return;
      if (info.status === "loading" || info.url) sawLoading = true;
      if (sawLoading && info.status === "complete") finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    const startMs = Date.now();
    chrome.tabs.onUpdated.addListener(onUpdated);
    if (!expectNavigation) {
      chrome.tabs.get(tabId).then((t) => {
        if (t && t.status === "complete") finish();
      }).catch(finish);
    }
    poll = setInterval(async () => {
      if (done) return;
      if (!sawLoading && Date.now() - startMs >= 350) sawLoading = true;
      if (!sawLoading || !attachedTabs.has(tabId)) return;
      try {
        const rs = await evalTab(tabId, "document.readyState");
        if (rs === "interactive" || rs === "complete") finish();
      } catch {}
    }, 200);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function checkNotPaused(tabId) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    let pagePaused = false;
    if (typeof tabId === "number" && attachedTabs.has(tabId)) {
      try {
        pagePaused = Boolean(await evalTab(tabId, "Boolean(window.__agyPaused)"));
      } catch {}
    }
    if (!privacyConfig.globalPaused && !pagePaused) return;
    await sleep(300);
  }
  throw new Error(t("errPaused", "Paused for manual control. Click Resume to continue."));
}

async function resolveTabId(params) {
  if (typeof params.tabId === "number") return params.tabId;
  const tabs = await chrome.tabs.query({ currentWindow: true, active: true });
  if (tabs[0]?.id != null) return tabs[0].id;
  const all = await chrome.tabs.query({});
  if (all[0]?.id != null) return all[0].id;
  throw new Error("No open Chrome tab found");
}

async function addToAgyGroup(tabId, windowId) {
  try {
    if (!chrome.tabGroups || !chrome.tabs.group) return;
    const g0 = await chrome.tabGroups.query({ windowId, title: "✦ MacPilot" });
    const g1 = g0.length ? g0 : await chrome.tabGroups.query({ windowId, title: "✦ AGY" });
    const g2 = g1.length ? g1 : await chrome.tabGroups.query({ windowId, title: "AGY" });
    if (g2.length > 0) {
      await chrome.tabs.group({ groupId: g2[0].id, tabIds: [tabId] });
      if (g2[0].title !== "✦ MacPilot") {
        await chrome.tabGroups.update(g2[0].id, { title: "✦ MacPilot", color: "purple" });
      }
    } else {
      const groupId = await chrome.tabs.group({ createProperties: { windowId }, tabIds: [tabId] });
      await chrome.tabGroups.update(groupId, { title: "✦ MacPilot", color: "purple" });
    }
  } catch {}
}

// ---------------------------------------------------------------------------
// Accessibility Tree Snapshot (pierces Shadow DOM, iframes, & OOPIFs)
// ---------------------------------------------------------------------------
const INTERACTIVE_ROLES = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "option",
  "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox",
  "menuitemradio", "slider", "spinbutton", "treeitem",
]);

const SEMANTIC_ROLES = new Set([
  ...INTERACTIVE_ROLES,
  "heading", "dialog", "alert", "alertdialog", "status", "navigation", "main",
  "banner", "form", "region", "table", "row", "cell", "columnheader", "StaticText",
]);

function collectFrameIds(frameTree, out = []) {
  if (!frameTree?.frame?.id) return out;
  out.push(frameTree.frame.id);
  for (const child of frameTree.childFrames || []) collectFrameIds(child, out);
  return out;
}

function getAxProp(node, name) {
  for (const p of node.properties || []) {
    if (p.name === name) return p.value?.value;
  }
  return undefined;
}

async function handleSnapshot(params) {
  const tabId = await resolveTabId(params);
  await ensureAttached(tabId);
  const maxNodes = Math.max(20, Math.min(400, Number(params.maxNodes ?? 150)));
  const st = getTabState(tabId);
  st.refs.clear();

  try { await cdp(tabId, "DOM.getDocument", { depth: 1, pierce: true }); } catch {}

  let frameIds = [undefined];
  try {
    const ft = await cdp(tabId, "Page.getFrameTree", {});
    const ids = collectFrameIds(ft.frameTree);
    if (ids.length > 0) frameIds = ids;
  } catch {}

  const lines = [];
  let refSeq = 1;

  const appendAxNodes = (nodes, sessionId, headerTag) => {
    if (headerTag && nodes.length > 0 && lines.length < maxNodes) {
      lines.push(headerTag);
    }
    for (const node of nodes) {
      if (lines.length >= maxNodes) break;
      if (node.ignored) continue;
      const role = node.role?.value || "";
      if (!SEMANTIC_ROLES.has(role)) continue;
      const name = String(node.name?.value || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (role === "StaticText" && (!name || name.length < 2)) continue;
      if (!name && !INTERACTIVE_ROLES.has(role)) continue;

      const attrs = [];
      if (INTERACTIVE_ROLES.has(role) && node.backendDOMNodeId) {
        const ref = `e${refSeq++}`;
        st.refs.set(ref, { backendDOMNodeId: node.backendDOMNodeId, sessionId });
        attrs.push(`ref=${ref}`);
      }
      const val = node.value?.value;
      if (val !== undefined && String(val) !== "") {
        const sensitiveField = /\b(password|passcode|card\s*number|cvv|cvc|security\s*code)\b/i.test(name);
        const displayVal = sensitiveField ? "••••" : String(val).slice(0, 40);
        attrs.push(`value=${JSON.stringify(displayVal)}`);
      }
      for (const flag of ["disabled", "checked", "expanded", "selected", "focused", "required"]) {
        const fv = getAxProp(node, flag);
        if (fv === true || fv === "mixed") attrs.push(`${flag}=${fv}`);
      }
      const level = getAxProp(node, "level");
      if (level !== undefined) attrs.push(`level=${level}`);

      const label = name ? ` ${JSON.stringify(name)}` : "";
      const meta = attrs.length ? ` [${attrs.join(" ")}]` : "";
      lines.push(`- ${role}${label}${meta}`);
    }
  };

  const frameResults = await Promise.all(
    frameIds.map(async (fid, fIdx) => {
      try {
        const res = await cdp(tabId, "Accessibility.getFullAXTree", fid ? { frameId: fid } : {});
        return { nodes: res?.nodes || [], sessionId: undefined, tag: fIdx > 0 ? `[iframe#${fIdx}]` : null };
      } catch {
        return { nodes: [], sessionId: undefined, tag: null };
      }
    })
  );
  for (const fr of frameResults) {
    if (lines.length >= maxNodes) break;
    appendAxNodes(fr.nodes, fr.sessionId, fr.tag);
  }

  const childEntries = Array.from(st.childSessions.entries());
  const oopifResults = await Promise.all(
    childEntries.map(async ([sessionId, frameUrl], idx) => {
      try {
        const res = await cdp(tabId, "Accessibility.getFullAXTree", {}, sessionId);
        return {
          nodes: res?.nodes || [],
          sessionId,
          tag: `[oopif#${idx + 1} ${String(frameUrl).slice(0, 60)}]`,
        };
      } catch {
        return { nodes: [], sessionId, tag: null };
      }
    })
  );
  for (const or of oopifResults) {
    if (lines.length >= maxNodes) break;
    appendAxNodes(or.nodes, or.sessionId, or.tag);
  }

  let tabInfo = { title: "", url: "" };
  try {
    const t = await chrome.tabs.get(tabId);
    tabInfo = { title: t.title || "", url: t.url || "" };
  } catch {}

  const header = [];
  if (st.dialog) header.push(`[ACTIVE DIALOG: ${st.dialog.type}] ${JSON.stringify(st.dialog.message)}`);
  header.push(`tabId=${tabId} title=${JSON.stringify(tabInfo.title)} url=${tabInfo.url} refs=${st.refs.size}`);
  void updateOverlay(tabId, { active: true });

  return {
    tabId,
    title: tabInfo.title,
    url: tabInfo.url,
    refCount: st.refs.size,
    dialog: st.dialog,
    tree: header.join("\n") + "\n" + lines.join("\n"),
  };
}

// ---------------------------------------------------------------------------
// Visual Overlay: virtual AGY cursor + edge glow + click ripple + takeover pill
// ---------------------------------------------------------------------------
async function updateOverlay(tabId, opts = {}) {
  const payload = {
    ...opts,
    i18n: {
      running: t("pillRunning", "✦ MacPilot Active"),
      paused: t("pillPaused", "⏸ Manual Control"),
      btnPause: t("pillBtnPause", "⏸ Pause"),
      btnResume: t("pillBtnResume", "▶ Resume"),
    },
  };
  try {
    await evalTab(
      tabId,
      `((o) => {
        if (!document.documentElement) return;
        let api = window.__agyOverlay;
        if (!api || !api.host || !api.host.isConnected) {
          const host = document.createElement("agy-chrome-overlay");
          host.setAttribute("aria-hidden", "true");
          const shadow = host.attachShadow({ mode: "closed" });
          const style = document.createElement("style");
          style.textContent = \`
            :host { all: initial; }
            .edge {
              position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
              box-shadow: inset 0 0 0 2.5px rgba(217, 119, 87, 0.72), inset 0 0 26px rgba(217, 119, 87, 0.24);
              opacity: 0; transition: opacity 220ms ease;
              animation: agy-edge-breathe 2.6s ease-in-out infinite;
            }
            @keyframes agy-edge-breathe {
              0%, 100% { box-shadow: inset 0 0 0 2.5px rgba(217, 119, 87, 0.65), inset 0 0 20px rgba(217, 119, 87, 0.18); }
              50% { box-shadow: inset 0 0 0 3px rgba(235, 138, 102, 0.9), inset 0 0 34px rgba(217, 119, 87, 0.34); }
            }
            .edge.on { opacity: 1; }
            .edge.paused { animation: none; box-shadow: inset 0 0 0 3px rgba(245, 158, 11, 0.85), inset 0 0 18px rgba(245, 158, 11, 0.25); }
            .cursor {
              position: fixed; top: 0; left: 0; pointer-events: none; z-index: 2147483647;
              display: flex; align-items: flex-start; gap: 4px; opacity: 0;
              transform: translate3d(-100px, -100px, 0);
              transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
              will-change: transform, opacity;
            }
            .cursor::before {
              content: ""; position: absolute; left: -16px; top: -16px; width: 40px; height: 40px;
              border-radius: 50%; pointer-events: none;
              background: radial-gradient(circle, rgba(217, 119, 87, 0.55) 0%, rgba(217, 119, 87, 0) 70%);
              animation: agy-glow 1.8s ease-in-out infinite;
            }
            @keyframes agy-glow {
              0%, 100% { transform: scale(0.92); opacity: 0.75; }
              50% { transform: scale(1.18); opacity: 1; }
            }
            .cursor.on { opacity: 1; }
            .cursor.press svg { transform: scale(0.84); }
            .cursor svg {
              position: relative; transition: transform 90ms ease;
              filter: drop-shadow(0 0 8px rgba(217, 119, 87, 0.85)) drop-shadow(0 2px 4px rgba(0,0,0,0.35));
            }
            .badge {
              position: relative; margin-top: 14px; padding: 2px 8px; border-radius: 999px;
              background: linear-gradient(135deg, #d97757, #c25938); color: #fff;
              font: 600 11px/1.35 -apple-system, BlinkMacSystemFont, sans-serif;
              letter-spacing: 0.2px; white-space: nowrap;
              box-shadow: 0 2px 10px rgba(217, 119, 87, 0.5);
            }
            .pill {
              position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
              display: flex; align-items: center; gap: 8px; padding: 6px 10px;
              border-radius: 999px; background: rgba(17, 24, 39, 0.88); color: #f9fafb;
              backdrop-filter: blur(8px); border: 1px solid rgba(139, 92, 246, 0.45);
              font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, sans-serif;
              box-shadow: 0 6px 20px rgba(0,0,0,0.28); pointer-events: auto;
              opacity: 0; transform: translateY(8px); transition: opacity 200ms ease, transform 200ms ease;
            }
            .pill.on { opacity: 1; transform: translateY(0); }
            .pill button {
              border: none; border-radius: 999px; padding: 3px 9px; cursor: pointer;
              background: #7c3aed; color: #fff; font: 600 11px/1.3 -apple-system, sans-serif;
            }
            .pill button.paused { background: #d97706; }
            .ripple {
              position: fixed; width: 22px; height: 22px; margin: -11px 0 0 -11px;
              border-radius: 50%; border: 2px solid #8b5cf6; background: rgba(139, 92, 246, 0.22);
              pointer-events: none; z-index: 2147483647;
              animation: agy-rip 420ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
            }
            @keyframes agy-rip {
              0% { transform: scale(0.35); opacity: 0.95; }
              100% { transform: scale(2.1); opacity: 0; }
            }
          \`;
          const edge = document.createElement("div");
          edge.className = "edge";
          const cursor = document.createElement("div");
          cursor.className = "cursor";
          cursor.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4 3L10.5 20.5L13.3 13.8L20 11L4 3Z" fill="#ffffff" stroke="#d97757" stroke-width="2" stroke-linejoin="round"/></svg><span class="badge">MacPilot</span>';
          const badge = cursor.querySelector(".badge");
          const pill = document.createElement("div");
          pill.className = "pill";
          const lblSpan = document.createElement("span");
          lblSpan.textContent = o.i18n.running;
          const pillBtn = document.createElement("button");
          pillBtn.type = "button";
          pillBtn.textContent = o.i18n.btnPause;
          pill.append(lblSpan, pillBtn);
          const pillText = lblSpan;
          pillBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            window.__agyPaused = !window.__agyPaused;
            if (window.__agyPaused) {
              edge.classList.add("paused");
              pillText.textContent = o.i18n.paused;
              pillBtn.textContent = o.i18n.btnResume;
              pillBtn.classList.add("paused");
            } else {
              edge.classList.remove("paused");
              pillText.textContent = o.i18n.running;
              pillBtn.textContent = o.i18n.btnPause;
              pillBtn.classList.remove("paused");
            }
          });
          shadow.append(style, edge, cursor, pill);
          document.documentElement.appendChild(host);
          let timer = null;
          let pressTimer = null;
          api = {
            host, edge, cursor, badge, pill,
            lastX: window.innerWidth / 2,
            lastY: window.innerHeight / 2,
            show(opts) {
              edge.classList.add("on");
              pill.classList.add("on");
              let x = opts.x;
              let y = opts.y;
              if (opts.useActiveElement && document.activeElement && document.activeElement !== document.body) {
                const r = document.activeElement.getBoundingClientRect();
                if (r.width > 0 || r.height > 0) {
                  x = r.left + r.width / 2;
                  y = r.top + r.height / 2;
                }
              }
              if (typeof x === "number" && typeof y === "number") {
                api.lastX = x;
                api.lastY = y;
                cursor.style.transform = "translate3d(" + Math.round(x) + "px," + Math.round(y) + "px,0)";
                cursor.classList.add("on");
              } else if (opts.label) {
                cursor.style.transform = "translate3d(" + Math.round(api.lastX) + "px," + Math.round(api.lastY) + "px,0)";
                cursor.classList.add("on");
              }
              if (opts.label) badge.textContent = opts.label;
              if (opts.ripple && typeof x === "number" && typeof y === "number") {
                cursor.classList.add("press");
                clearTimeout(pressTimer);
                pressTimer = setTimeout(() => cursor.classList.remove("press"), 130);
                const rip = document.createElement("div");
                rip.className = "ripple";
                rip.style.left = Math.round(x) + "px";
                rip.style.top = Math.round(y) + "px";
                shadow.appendChild(rip);
                setTimeout(() => rip.remove(), 450);
              }
              clearTimeout(timer);
              timer = setTimeout(() => {
                if (!window.__agyPaused) {
                  edge.classList.remove("on");
                  cursor.classList.remove("on");
                  pill.classList.remove("on");
                }
              }, 8000);
            }
          };
          window.__agyOverlay = api;
        }
        if (!window.__agyFaviconStamped && document.head) {
          window.__agyFaviconStamped = true;
          (async () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = 32; canvas.height = 32;
              const ctx = canvas.getContext("2d");
              if (!ctx) return;
              let drewOrig = false;
              const existing = document.querySelector('link[rel~="icon"]:not([data-agy-favicon])');
              if (existing && existing.href) {
                try {
                  const img = new Image();
                  img.crossOrigin = "anonymous";
                  await new Promise((res, rej) => {
                    img.onload = res; img.onerror = rej; setTimeout(rej, 800); img.src = existing.href;
                  });
                  ctx.drawImage(img, 0, 0, 32, 32);
                  drewOrig = true;
                } catch {}
              }
              if (!drewOrig) {
                ctx.fillStyle = "#7c3aed";
                ctx.beginPath(); ctx.roundRect(2, 2, 28, 28, 7); ctx.fill();
                ctx.fillStyle = "#ffffff";
                ctx.font = "bold 18px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
                ctx.fillText("✦", 16, 17);
              } else {
                ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(24, 24, 8, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = "#7c3aed"; ctx.beginPath(); ctx.arc(24, 24, 6, 0, Math.PI * 2); ctx.fill();
              }
              const link = document.querySelector('link[data-agy-favicon="1"]') || document.createElement("link");
              link.rel = "icon"; link.type = "image/png"; link.setAttribute("data-agy-favicon", "1");
              link.href = canvas.toDataURL("image/png");
              document.head.appendChild(link);
            } catch {}
          })();
        }
        api.show(o);
      })(${JSON.stringify(payload)})`
    );
  } catch {}
}

// ---------------------------------------------------------------------------
// Action handlers
// ---------------------------------------------------------------------------
async function resolveRefEntry(tabId, ref) {
  const st = getTabState(tabId);
  const entry = st.refs.get(ref);
  if (!entry) throw new Error(`Unknown or expired ref '${ref}'. Call action='snapshot' first.`);
  return entry;
}

async function resolveSelectorBackendNode(tabId, selector) {
  const res = await cdp(tabId, "Runtime.evaluate", {
    expression: `document.querySelector(${JSON.stringify(selector)})`,
    returnByValue: false,
  });
  const objectId = res?.result?.objectId;
  if (!objectId) throw new Error(`Element not found: ${selector}`);
  const desc = await cdp(tabId, "DOM.describeNode", { objectId });
  if (!desc?.node?.backendNodeId) throw new Error(`Failed to resolve backendNodeId for: ${selector}`);
  return desc.node.backendNodeId;
}

async function handleScreenshot(params) {
  const tabId = await resolveTabId(params);
  await ensureAttached(tabId);
  const quality = Math.max(20, Math.min(95, Number(params.quality ?? 50)));
  const maskPasswords = privacyConfig.privacyEnabled || params.maskPasswords !== false;
  const st = getTabState(tabId);

  const blurExpr = `(() => {
    const walk = (root) => {
      if (!root) return;
      root.querySelectorAll('input[type="password"], input[autocomplete*="password"], input[autocomplete*="cc-"]').forEach((el) => {
        el.setAttribute("data-agy-orig-filter", el.style.filter || "");
        el.setAttribute("data-agy-orig-textsec", el.style.webkitTextSecurity || "");
        el.style.filter = "blur(8px)";
        el.style.webkitTextSecurity = "disc";
      });
      root.querySelectorAll("*").forEach((el) => {
        if (el.shadowRoot) walk(el.shadowRoot);
      });
      root.querySelectorAll("iframe").forEach((fr) => {
        try { if (fr.contentDocument) walk(fr.contentDocument); } catch {}
      });
    };
    walk(document);
  })()`;

  const unblurExpr = `(() => {
    const walk = (root) => {
      if (!root) return;
      root.querySelectorAll('[data-agy-orig-filter]').forEach((el) => {
        el.style.filter = el.getAttribute("data-agy-orig-filter") || "";
        el.style.webkitTextSecurity = el.getAttribute("data-agy-orig-textsec") || "";
        el.removeAttribute("data-agy-orig-filter");
        el.removeAttribute("data-agy-orig-textsec");
      });
      root.querySelectorAll("*").forEach((el) => {
        if (el.shadowRoot) walk(el.shadowRoot);
      });
      root.querySelectorAll("iframe").forEach((fr) => {
        try { if (fr.contentDocument) walk(fr.contentDocument); } catch {}
      });
    };
    walk(document);
  })()`;

  if (maskPasswords) {
    try { await evalTab(tabId, blurExpr); } catch {}
    for (const sessionId of st.childSessions.keys()) {
      try { await cdp(tabId, "Runtime.evaluate", { expression: blurExpr, returnByValue: true }, sessionId); } catch {}
    }
  }

  let shot;
  try {
    shot = await cdp(tabId, "Page.captureScreenshot", {
      format: "jpeg",
      quality,
      fromSurface: true,
    });
  } finally {
    if (maskPasswords) {
      try { await evalTab(tabId, unblurExpr); } catch {}
      for (const sessionId of st.childSessions.keys()) {
        try { await cdp(tabId, "Runtime.evaluate", { expression: unblurExpr, returnByValue: true }, sessionId); } catch {}
      }
    }
  }

  const meta = await evalTab(
    tabId,
    `({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1, title: document.title, url: location.href })`
  );
  return {
    tabId,
    data: shot.data,
    mimeType: "image/jpeg",
    width: meta?.width || 0,
    height: meta?.height || 0,
    dpr: meta?.dpr || 1,
    title: meta?.title || "",
    url: meta?.url || "",
  };
}

async function handleClick(params) {
  const tabId = await resolveTabId(params);
  let x;
  let y;
  let sessionId;

  if (params.ref) {
    const entry = await resolveRefEntry(tabId, String(params.ref));
    const backendNodeId = entry.backendDOMNodeId;
    sessionId = entry.sessionId;
    try { await cdp(tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId }, sessionId); } catch {}
    try {
      const box = await cdp(tabId, "DOM.getBoxModel", { backendNodeId }, sessionId);
      const q = box?.model?.content;
      if (Array.isArray(q) && q.length >= 8) {
        x = (q[0] + q[2] + q[4] + q[6]) / 4;
        y = (q[1] + q[3] + q[5] + q[7]) / 4;
      }
    } catch {}

    if (x === undefined || y === undefined) {
      const resolved = await cdp(tabId, "DOM.resolveNode", { backendNodeId }, sessionId);
      const objectId = resolved?.object?.objectId;
      if (!objectId) throw new Error(`Ref '${params.ref}' is no longer attached to DOM`);
      const rect = await cdp(
        tabId,
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: `function() {
            this.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
            const r = this.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) { this.click(); return { direct: true }; }
            let ox = 0, oy = 0;
            try {
              let win = this.ownerDocument && this.ownerDocument.defaultView;
              while (win && win !== window.top && win.frameElement) {
                const fr = win.frameElement.getBoundingClientRect();
                ox += fr.left;
                oy += fr.top;
                win = win.parent;
              }
            } catch {}
            return { x: ox + r.left + r.width / 2, y: oy + r.top + r.height / 2 };
          }`,
          returnByValue: true,
        },
        sessionId
      );
      const val = rect?.result?.value;
      if (val?.direct) return { tabId, ref: params.ref, clickedDirect: true };
      if (!val) throw new Error(`Failed to locate ref '${params.ref}'`);
      x = val.x;
      y = val.y;
    }
  } else if (params.selector) {
    const rect = await evalTab(
      tabId,
      `(() => {
        const el = document.querySelector(${JSON.stringify(params.selector)});
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
      })()`
    );
    if (!rect || (rect.w === 0 && rect.h === 0)) throw new Error(`Element not found or zero-sized: ${params.selector}`);
    x = rect.x;
    y = rect.y;
  } else if (Array.isArray(params.coordinate) && params.coordinate.length === 2) {
    x = Number(params.coordinate[0]);
    y = Number(params.coordinate[1]);
  } else {
    throw new Error("click requires 'ref', 'selector', or 'coordinate: [x, y]'");
  }

  const button = params.button === "right" ? "right" : params.button === "middle" ? "middle" : "left";
  const clickCount = Math.max(1, Math.min(3, Number(params.clickCount ?? 1)));

  if (!sessionId) void updateOverlay(tabId, { x, y, label: t("cursorClick", "MacPilot · Click"), ripple: true });
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
  for (let i = 1; i <= clickCount; i++) {
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: i }, sessionId);
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: i }, sessionId);
  }
  return { tabId, clicked: [Math.round(x), Math.round(y)], button, clickCount };
}

async function handleType(params) {
  const tabId = await resolveTabId(params);
  const text = params.text;
  if (text == null) throw new Error("'text' is required for type");
  let sessionId;

  if (params.ref) {
    const entry = await resolveRefEntry(tabId, String(params.ref));
    const backendNodeId = entry.backendDOMNodeId;
    sessionId = entry.sessionId;
    try { await cdp(tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId }, sessionId); } catch {}
    await cdp(tabId, "DOM.focus", { backendNodeId }, sessionId);
    if (params.clear) {
      const resolved = await cdp(tabId, "DOM.resolveNode", { backendNodeId }, sessionId);
      if (resolved?.object?.objectId) {
        await cdp(
          tabId,
          "Runtime.callFunctionOn",
          {
            objectId: resolved.object.objectId,
            functionDeclaration: `function() {
              if ("value" in this) { this.value = ""; this.dispatchEvent(new Event("input", { bubbles: true })); }
              else if (this.isContentEditable) { this.textContent = ""; }
            }`,
          },
          sessionId
        );
      }
    }
  } else if (params.selector) {
    const ok = await evalTab(
      tabId,
      `(() => {
        const el = document.querySelector(${JSON.stringify(params.selector)});
        if (!el) return false;
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        el.focus();
        ${params.clear ? `if ("value" in el) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); } else if (el.isContentEditable) { el.textContent = ""; }` : ""}
        return true;
      })()`
    );
    if (!ok) throw new Error(`Element not found: ${params.selector}`);
  } else if (params.clear) {
    await evalTab(
      tabId,
      `(() => {
        const el = document.activeElement;
        if (!el) return;
        if ("value" in el) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); }
        else if (el.isContentEditable) { el.textContent = ""; }
      })()`
    );
  }

  if (!sessionId) void updateOverlay(tabId, { useActiveElement: true, label: t("cursorType", "MacPilot · Type") });
  await cdp(tabId, "Input.insertText", { text: String(text) }, sessionId);
  return { tabId, typedLength: String(text).length };
}

const KEY_DEFS = {
  enter: { key: "Enter", code: "Enter", keyCode: 13 },
  return: { key: "Enter", code: "Enter", keyCode: 13 },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
};

async function handleKey(params) {
  const tabId = await resolveTabId(params);
  const combo = String(params.text || params.key || "").trim();
  if (!combo) throw new Error("'text' is required for key");

  const parts = combo.split("+").map((p) => p.trim()).filter(Boolean);
  let modifiers = 0;
  let mainPart = "";
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === "alt" || low === "option") modifiers |= 1;
    else if (low === "ctrl" || low === "control") modifiers |= 2;
    else if (low === "cmd" || low === "command" || low === "meta" || low === "super") modifiers |= 4;
    else if (low === "shift") modifiers |= 8;
    else mainPart = p;
  }
  if (!mainPart) throw new Error(`No key specified in: ${combo}`);

  const isDigit = /^[0-9]$/.test(mainPart);
  const def = KEY_DEFS[mainPart.toLowerCase()] || {
    key: mainPart,
    code: isDigit ? `Digit${mainPart}` : mainPart.length === 1 ? `Key${mainPart.toUpperCase()}` : mainPart,
    keyCode: mainPart.length === 1 ? mainPart.toUpperCase().charCodeAt(0) : 0,
  };

  const downParams = {
    type: "keyDown",
    key: def.key,
    code: def.code,
    windowsVirtualKeyCode: def.keyCode,
    nativeVirtualKeyCode: def.keyCode,
    modifiers,
  };
  if ((modifiers & (1 | 2 | 4)) === 0) {
    if (def.key === "Enter") downParams.text = "\r";
    else if (def.key.length === 1) downParams.text = def.key;
  }

  await cdp(tabId, "Input.dispatchKeyEvent", downParams);
  await cdp(tabId, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: def.key,
    code: def.code,
    windowsVirtualKeyCode: def.keyCode,
    nativeVirtualKeyCode: def.keyCode,
    modifiers,
  });
  return { tabId, pressed: combo };
}

async function handleScroll(params) {
  const tabId = await resolveTabId(params);
  const dir = params.direction || "down";
  const amount = Math.max(50, Number(params.amount ?? 400));
  const [x, y] = Array.isArray(params.coordinate) && params.coordinate.length === 2
    ? [Number(params.coordinate[0]), Number(params.coordinate[1])]
    : [400, 300];

  let deltaX = 0;
  let deltaY = 0;
  if (dir === "down") deltaY = amount;
  else if (dir === "up") deltaY = -amount;
  else if (dir === "right") deltaX = amount;
  else if (dir === "left") deltaX = -amount;
  else throw new Error(`Unsupported scroll direction: ${dir}`);

  void updateOverlay(tabId, { x, y, label: t("cursorScroll", "MacPilot · Scroll") });
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX, deltaY });
  return { tabId, scrolled: { dir, amount } };
}

async function handleGetDom(params) {
  const tabId = await resolveTabId(params);
  const maxChars = Math.max(500, Math.min(16000, Number(params.maxChars ?? 4000)));
  return await evalTab(
    tabId,
    `(() => {
      function cssPath(el) {
        if (el.id) return "#" + CSS.escape(el.id);
        const name = el.getAttribute("name");
        if (name && document.querySelectorAll('[name="' + CSS.escape(name) + '"]').length === 1) {
          return el.tagName.toLowerCase() + '[name="' + CSS.escape(name) + '"]';
        }
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && parts.length < 4) {
          let seg = cur.tagName.toLowerCase();
          if (cur.id) { parts.unshift("#" + CSS.escape(cur.id)); break; }
          const parent = cur.parentElement;
          if (parent) {
            const sibs = Array.from(parent.children).filter(c => c.tagName === cur.tagName);
            if (sibs.length > 1) seg += ":nth-of-type(" + (sibs.indexOf(cur) + 1) + ")";
          }
          parts.unshift(seg);
          cur = parent;
        }
        return parts.join(" > ");
      }
      const elements = [];
      const nodes = document.querySelectorAll('a, button, input, textarea, select, [role="button"], [role="link"]');
      for (const el of nodes) {
        if (elements.length >= 80) break;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        const isSensitiveInput =
          el.tagName === "INPUT" &&
          (el.type === "password" || /password|cc-/i.test(el.getAttribute("autocomplete") || ""));
        const rawVal = isSensitiveInput ? (el.value ? "••••" : "") : (el.value || "");
        const txt = (el.innerText || rawVal || el.getAttribute("placeholder") || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 60);
        elements.push({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute("type") || undefined,
          text: txt,
          selector: cssPath(el),
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
        });
      }
      const bodyText = (document.body?.innerText || "").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, ${maxChars});
      return {
        title: document.title,
        url: location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        text: bodyText,
        elements,
      };
    })()`
  );
}

async function handleReadConsole(params) {
  const tabId = await resolveTabId(params);
  await ensureAttached(tabId);
  const st = getTabState(tabId);
  let items = st.console;
  if (params.level) items = items.filter((i) => i.level === params.level);
  if (params.pattern) {
    const re = new RegExp(String(params.pattern), "i");
    items = items.filter((i) => re.test(i.text));
  }
  const limit = Math.max(1, Math.min(100, Number(params.limit ?? 50)));
  const out = items.slice(-limit);
  if (params.clear) st.console = [];
  return { tabId, count: out.length, messages: out };
}

async function handleReadNetwork(params) {
  const tabId = await resolveTabId(params);
  await ensureAttached(tabId);
  const st = getTabState(tabId);
  let items = st.network;
  if (params.onlyFailed) {
    items = items.filter((i) => i.error || (typeof i.status === "number" && i.status >= 400));
  }
  if (params.pattern) {
    const re = new RegExp(String(params.pattern), "i");
    items = items.filter((i) => re.test(i.url));
  }
  const limit = Math.max(1, Math.min(100, Number(params.limit ?? 50)));
  const out = items.slice(-limit).map(({ startMs, ...rest }) => rest);
  if (params.clear) {
    st.network = [];
    st.networkById.clear();
  }
  return { tabId, count: out.length, requests: out };
}

async function handleReadNetworkBody(params) {
  const tabId = await resolveTabId(params);
  if (!params.requestId) throw new Error("'requestId' is required for read_network_body");
  const maxChars = Math.max(200, Math.min(50000, Number(params.maxChars ?? 8000)));
  const res = await cdp(tabId, "Network.getResponseBody", { requestId: String(params.requestId) });
  const raw = String(res?.body || "");
  return {
    tabId,
    requestId: params.requestId,
    base64Encoded: Boolean(res?.base64Encoded),
    truncated: raw.length > maxChars,
    body: raw.slice(0, maxChars),
  };
}

async function handleStorage(params) {
  const tabId = await resolveTabId(params);
  await ensureAttached(tabId);
  const op = String(params.op || "get_cookies");
  if (op === "get_cookies") {
    const res = await cdp(tabId, "Network.getCookies", {});
    return { tabId, op, cookies: res?.cookies || [] };
  }
  if (op === "set_cookie") {
    const cookie = params.cookie || {};
    const res = await cdp(tabId, "Network.setCookie", cookie);
    return { tabId, op, success: Boolean(res?.success) };
  }
  if (op === "delete_cookie") {
    await cdp(tabId, "Network.deleteCookies", { name: params.key, url: params.url });
    return { tabId, op, deleted: params.key };
  }
  if (op === "get_local_storage") {
    const val = await evalTab(
      tabId,
      params.key
        ? `localStorage.getItem(${JSON.stringify(String(params.key))})`
        : `Object.fromEntries(Object.entries(localStorage))`
    );
    return { tabId, op, data: val };
  }
  if (op === "set_local_storage") {
    if (!params.key) throw new Error("'key' is required for set_local_storage");
    await evalTab(tabId, `localStorage.setItem(${JSON.stringify(String(params.key))}, ${JSON.stringify(String(params.value ?? ""))})`);
    return { tabId, op, key: params.key };
  }
  throw new Error(`Unsupported storage op: ${op}`);
}

async function handleEmulateViewport(params) {
  const tabId = await resolveTabId(params);
  if (params.reset) {
    await cdp(tabId, "Emulation.clearDeviceMetricsOverride", {});
    return { tabId, reset: true };
  }
  const width = Math.max(320, Number(params.width ?? 390));
  const height = Math.max(320, Number(params.height ?? 844));
  const deviceScaleFactor = Number(params.dpr ?? (params.mobile ? 2 : 1));
  const mobile = Boolean(params.mobile);
  await cdp(tabId, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile });
  return { tabId, width, height, deviceScaleFactor, mobile };
}

async function handleDialog(params) {
  const tabId = await resolveTabId(params);
  const accept = params.accept !== false;
  const cdpParams = { accept };
  if (params.promptText !== undefined) cdpParams.promptText = String(params.promptText);
  await cdp(tabId, "Page.handleJavaScriptDialog", cdpParams);
  getTabState(tabId).dialog = null;
  return { tabId, handled: true, accept };
}

async function handleUploadFile(params) {
  const tabId = await resolveTabId(params);
  const files = Array.isArray(params.files) ? params.files.map(String) : [];
  if (!files.length) throw new Error("'files' (non-empty array of local paths) is required");

  let backendNodeId;
  let sessionId;
  if (params.ref) {
    const entry = await resolveRefEntry(tabId, String(params.ref));
    backendNodeId = entry.backendDOMNodeId;
    sessionId = entry.sessionId;
  } else if (params.selector) {
    backendNodeId = await resolveSelectorBackendNode(tabId, String(params.selector));
  } else {
    throw new Error("upload_file requires 'ref' or 'selector'");
  }
  await cdp(tabId, "DOM.setFileInputFiles", { backendNodeId, files }, sessionId);
  return { tabId, uploaded: files.length, files };
}

async function dispatch(method, params) {
  await privacyReady;
  if (method !== "list_tabs") {
    if (privacyConfig.globalPaused) {
      throw new Error(t("errPaused", "Paused for manual control. Click Resume to continue."));
    }
    const tabScopedPauseMethods = new Set([
      "navigate", "snapshot", "screenshot", "click", "type", "key", "scroll",
      "get_dom", "read_console", "read_network", "read_network_body", "storage",
      "emulate_viewport", "handle_dialog", "upload_file", "eval_js",
    ]);
    if (tabScopedPauseMethods.has(method)) {
      const tid = await resolveTabId(params);
      await checkNotPaused(tid);
    }
  }
  const maybeAttachSnapshot = async (res) => {
    if (params.snapshot_after === true && res && typeof res.tabId === "number") {
      await sleep(80);
      const snap = await handleSnapshot({ tabId: res.tabId, maxNodes: params.maxNodes });
      return { ...res, snapshot: snap.tree };
    }
    return res;
  };
  switch (method) {
    case "list_tabs": {
      const tabs = await chrome.tabs.query({});
      return tabs.map((t) => ({
        tabId: t.id,
        windowId: t.windowId,
        groupId: t.groupId,
        active: Boolean(t.active),
        title: t.title || "",
        url: t.url || "",
      }));
    }
    case "open_tab": {
      const url = String(params.url || "about:blank");
      await assertUrlAllowed(url);
      const tab = await chrome.tabs.create({ url, active: Boolean(params.activate) });
      if (tab.id != null && params.group !== false) {
        await addToAgyGroup(tab.id, tab.windowId);
      }
      if (params.waitForLoad !== false && tab.id != null) {
        await waitForTabComplete(tab.id, 4000, false);
      }
      const latest = tab.id != null ? await chrome.tabs.get(tab.id).catch(() => tab) : tab;
      if (latest.id != null) void updateOverlay(latest.id, { active: true });
      return await maybeAttachSnapshot({ tabId: latest.id, url: latest.url || url, title: latest.title || "" });
    }
    case "close_tab": {
      const tabId = await resolveTabId(params);
      await chrome.tabs.remove(tabId);
      attachedTabs.delete(tabId);
      tabStates.delete(tabId);
      return { closed: tabId };
    }
    case "close_group": {
      if (!chrome.tabGroups) return { closed: 0 };
      const g0 = await chrome.tabGroups.query({ title: "✦ MacPilot" });
      const g1 = await chrome.tabGroups.query({ title: "✦ AGY" });
      const g2 = await chrome.tabGroups.query({ title: "AGY" });
      const groupIds = new Set([...g0, ...g1, ...g2].map((g) => g.id));
      const tabs = await chrome.tabs.query({});
      const toClose = tabs.filter((t) => groupIds.has(t.groupId) && t.id != null).map((t) => t.id);
      if (toClose.length > 0) {
        await chrome.tabs.remove(toClose);
        for (const tid of toClose) {
          attachedTabs.delete(tid);
          tabStates.delete(tid);
        }
      }
      return { closed: toClose.length, tabIds: toClose };
    }
    case "navigate": {
      const tabId = await resolveTabId(params);
      const url = String(params.url || "");
      if (!url) throw new Error("'url' is required for navigate");
      await assertUrlAllowed(url);
      await chrome.tabs.update(tabId, { url });
      if (params.waitForLoad !== false) await waitForTabComplete(tabId, 4000, true);
      const latest = await chrome.tabs.get(tabId);
      void updateOverlay(tabId, { active: true });
      return await maybeAttachSnapshot({ tabId, url: latest.url || url, title: latest.title || "" });
    }
    case "snapshot":
      return await handleSnapshot(params);
    case "screenshot":
      return await handleScreenshot(params);
    case "click":
      return await maybeAttachSnapshot(await handleClick(params));
    case "type":
      return await maybeAttachSnapshot(await handleType(params));
    case "key":
      return await maybeAttachSnapshot(await handleKey(params));
    case "scroll":
      return await maybeAttachSnapshot(await handleScroll(params));
    case "get_dom":
      return await handleGetDom(params);
    case "read_console":
      return await handleReadConsole(params);
    case "read_network":
      return await handleReadNetwork(params);
    case "read_network_body":
      return await handleReadNetworkBody(params);
    case "storage":
      return await handleStorage(params);
    case "emulate_viewport":
      return await handleEmulateViewport(params);
    case "handle_dialog":
      return await handleDialog(params);
    case "upload_file":
      return await handleUploadFile(params);
    case "eval_js": {
      const tabId = await resolveTabId(params);
      if (!params.expression) throw new Error("'expression' is required for eval_js");
      const value = await evalTab(tabId, String(params.expression));
      return { tabId, value };
    }
    case "wait": {
      if (params.selector) {
        const tabId = await resolveTabId(params);
        const timeoutMs = Math.max(500, Math.min(30000, Number(params.timeoutMs ?? 10000)));
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const found = await evalTab(tabId, `Boolean(document.querySelector(${JSON.stringify(params.selector)}))`);
          if (found) return { tabId, found: params.selector };
          await sleep(250);
        }
        throw new Error(`Timed out waiting for selector: ${params.selector}`);
      }
      const dur = Math.max(0.05, Math.min(10, Number(params.duration ?? 0.5)));
      await sleep(dur * 1000);
      return { waited: dur };
    }
    case "batch": {
      const actions = Array.isArray(params.actions) ? params.actions : [];
      if (!actions.length) throw new Error("'actions' must be a non-empty array");
      let currentTabId = typeof params.tabId === "number" ? params.tabId : undefined;
      const logs = [];
      for (let i = 0; i < actions.length; i++) {
        const sub = { ...actions[i] };
        if (sub.tabId == null && currentTabId != null) sub.tabId = currentTabId;
        const subMethod = sub.action;
        const res = await dispatch(subMethod, sub);
        if (res && typeof res.tabId === "number") currentTabId = res.tabId;
        logs.push({ step: i + 1, action: subMethod, result: res });
        if (i < actions.length - 1) await sleep(40);
      }
      let snapshot = null;
      let screenshot = null;
      const wantSnap = params.snapshot_after === true;
      const wantShot = params.screenshot_after === true || (params.screenshot_after !== false && !wantSnap);
      if (currentTabId != null && (wantSnap || wantShot)) {
        await sleep(80);
      }
      if (wantSnap && currentTabId != null) {
        const snap = await handleSnapshot({ tabId: currentTabId, maxNodes: params.maxNodes });
        snapshot = snap.tree;
      }
      if (wantShot && currentTabId != null) {
        screenshot = await handleScreenshot({ tabId: currentTabId, quality: params.quality ?? 50 });
      }
      return { tabId: currentTabId, steps: logs, snapshot, screenshot };
    }
    default:
      throw new Error(`Unsupported method: ${method}`);
  }
}
