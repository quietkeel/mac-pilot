import type { SemanticActParams } from "../core/protocol.ts";
import { lookupActionCache, saveActionCache, type CachedActionEntry } from "./cache.ts";

export interface AxNodeEntry {
  role: string;
  name: string;
  ref: string;
  raw: string;
}

const CLICK_ROLES = new Set([
  "button",
  "link",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "checkbox",
  "radio",
  "switch",
  "option",
  "treeitem",
]);

const TYPE_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

export function parseSnapshotNodes(tree: string): AxNodeEntry[] {
  const nodes: AxNodeEntry[] = [];
  for (const line of tree.split("\n")) {
    const m = line.match(/^- (\S+)(?:\s+("(?:[^"\\]|\\.)*"))?(?:\s+\[([^\]]+)\])?/);
    if (!m) continue;
    const role = m[1];
    let name = "";
    if (m[2]) {
      try {
        name = JSON.parse(m[2]);
      } catch {
        name = m[2].slice(1, -1);
      }
    }
    const attrs = m[3] || "";
    const refMatch = attrs.match(/\bref=([ed]\d+)\b/);
    if (!refMatch) continue;
    nodes.push({ role, name, ref: refMatch[1], raw: line });
  }
  return nodes;
}

export function scoreNode(
  node: AxNodeEntry,
  target: string,
  operation: string,
  cached?: CachedActionEntry | null
): number {
  const q = target.trim().toLowerCase();
  const n = node.name.trim().toLowerCase();
  if (!q) return 0;

  let textScore = 0;
  if (n === q) {
    textScore = 100;
  } else if (n.startsWith(q)) {
    textScore = 75;
  } else if (n.includes(q)) {
    textScore = 55;
  } else {
    const qTokens = q.split(/\s+/).filter(Boolean);
    const hits = qTokens.filter((t) => n.includes(t)).length;
    if (hits > 0) {
      textScore = Math.round((hits / qTokens.length) * 40);
    }
  }

  if (textScore === 0) return 0;

  let roleBonus = 0;
  if (operation === "type" && TYPE_ROLES.has(node.role)) {
    roleBonus = 30;
  } else if (operation === "click" && CLICK_ROLES.has(node.role)) {
    roleBonus = 25;
  } else if (operation === "find" && (CLICK_ROLES.has(node.role) || TYPE_ROLES.has(node.role))) {
    roleBonus = 15;
  }

  let cacheBonus = 0;
  if (cached && cached.role === node.role && cached.name.trim().toLowerCase() === n) {
    cacheBonus = 35;
  }

  const lenPenalty = Math.min(10, Math.floor(Math.max(0, n.length - q.length) / 8));
  return textScore + roleBonus + cacheBonus - lenPenalty;
}

export function findBestMatch(
  tree: string,
  target: string,
  operation: string,
  cached?: CachedActionEntry | null
): (AxNodeEntry & { score: number; cacheHit: boolean }) | null {
  const nodes = parseSnapshotNodes(tree);
  let best: (AxNodeEntry & { score: number; cacheHit: boolean }) | null = null;
  for (const node of nodes) {
    const s = scoreNode(node, target, operation, cached);
    if (s > 0 && (!best || s > best.score)) {
      const cacheHit = Boolean(
        cached && cached.role === node.role && cached.name.trim().toLowerCase() === node.name.trim().toLowerCase()
      );
      best = { ...node, score: s, cacheHit };
    }
  }
  return best;
}

export async function semanticAct(
  callExt: (method: string, params: Record<string, unknown>) => Promise<any>,
  params: SemanticActParams
) {
  const target = String(params.target || "").trim();
  if (!target) throw new Error("'target' is required for action='act'");
  const operation = params.operation || (params.text !== undefined ? "type" : "click");
  const baseTab = typeof params.tabId === "number" ? { tabId: params.tabId } : {};

  let snap = await callExt("snapshot", baseTab);
  let pageUrl = String(snap?.url || "");
  if (!pageUrl) {
    const m = String(snap?.tree || "").match(/\burl=(\S+)/);
    if (m) pageUrl = m[1];
  }
  const cached = pageUrl ? lookupActionCache(pageUrl, operation, target) : null;
  let match = findBestMatch(String(snap?.tree || ""), target, operation, cached);

  if (!match) {
    await Bun.sleep(400);
    snap = await callExt("snapshot", baseTab);
    pageUrl = String(snap?.url || pageUrl);
    match = findBestMatch(String(snap?.tree || ""), target, operation, cached);
  }

  if (!match) {
    throw new Error(`Could not find element matching target=${JSON.stringify(target)} for operation='${operation}'`);
  }

  if (pageUrl) {
    saveActionCache(pageUrl, operation, target, match.role, match.name);
  }

  const tabId = snap.tabId as number;
  if (operation === "find") {
    return {
      tabId,
      operation,
      cacheHit: match.cacheHit,
      matched: match,
    };
  }

  if (operation === "type") {
    if (params.text === undefined) throw new Error("'text' is required when operation='type'");
    const res = await callExt("type", {
      tabId,
      ref: match.ref,
      text: String(params.text),
      clear: Boolean(params.clear),
    });
    return { tabId, operation, cacheHit: match.cacheHit, matched: match, result: res };
  }

  const res = await callExt("click", { tabId, ref: match.ref });
  return { tabId, operation, cacheHit: match.cacheHit, matched: match, result: res };
}

export async function semanticDesktopAct(
  callDesktop: (args: Record<string, unknown>) => Promise<any>,
  params: Record<string, unknown>
) {
  const target = String(params.target || "").trim();
  if (!target) throw new Error("'target' is required for desktop.act");
  const operation = String(params.operation || (params.text !== undefined ? "type" : "click"));
  const app = params.app ? String(params.app) : undefined;
  const pid = typeof params.pid === "number" ? params.pid : undefined;

  let snap = await callDesktop({ action: "snapshot", app, pid, maxNodes: params.maxNodes ?? 120 });
  const appKey = `desktop://${String(snap?.app || app || "frontmost").toLowerCase()}`;
  const cached = lookupActionCache(appKey, operation, target);
  let match = findBestMatch(String(snap?.tree || ""), target, operation, cached);

  if (!match) {
    await Bun.sleep(350);
    snap = await callDesktop({ action: "snapshot", app, pid, maxNodes: params.maxNodes ?? 120 });
    match = findBestMatch(String(snap?.tree || ""), target, operation, cached);
  }

  if (!match) {
    throw new Error(`Could not find desktop UI element matching target=${JSON.stringify(target)} in ${snap?.app || app || "app"}`);
  }

  saveActionCache(appKey, operation, target, match.role, match.name);

  if (operation === "find") {
    const out = { app: snap.app, pid: snap.pid, operation, cacheHit: match.cacheHit, matched: match };
    return { ...out, text: JSON.stringify(out) };
  }

  let res: any;
  if (operation === "type") {
    if (params.text === undefined) throw new Error("'text' is required when operation='type'");
    res = await callDesktop({
      action: "type_ref",
      ref: match.ref,
      text: String(params.text),
      clear: Boolean(params.clear),
    });
  } else {
    res = await callDesktop({ action: "click_ref", ref: match.ref });
  }

  const out: Record<string, unknown> = {
    app: snap.app,
    pid: snap.pid,
    operation,
    cacheHit: match.cacheHit,
    matched: match,
    result: res,
  };
  let text = JSON.stringify(out);

  if (params.snapshot_after === true) {
    await Bun.sleep(80);
    const afterSnap = await callDesktop({
      action: "snapshot",
      app: snap.app,
      pid: snap.pid,
      maxNodes: params.maxNodes ?? 120,
    });
    if (afterSnap?.tree) {
      out.snapshot = afterSnap.tree;
      text += `\n${afterSnap.tree}`;
    }
  }
  if (params.screenshot_after === true) {
    await Bun.sleep(80);
    const afterShot = await callDesktop({
      action: "screenshot",
      app: snap.app,
      max_width: params.max_width ?? 1024,
    });
    if (afterShot?.image) out.image = afterShot.image;
  }

  out.text = text;
  return out;
}
