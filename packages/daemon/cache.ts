import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getConfigDir } from "../core/token.ts";

export interface CachedActionEntry {
  role: string;
  name: string;
  hitCount: number;
  updatedAt: number;
}

export interface MacroStep {
  method: string;
  params: Record<string, unknown>;
}

export interface MacroRecord {
  name: string;
  createdAt: number;
  steps: MacroStep[];
}

const MAX_CACHE_ENTRIES = 500;
let cachedActionCount: number | null = null;
let cachedConfigDir: string | null = null;

function actionCachePath(): string {
  return join(getConfigDir(), "action-cache.json");
}

function macrosPath(): string {
  return join(getConfigDir(), "macros.json");
}

function readJsonMap<T>(path: string): Record<string, T> {
  try {
    if (!existsSync(path)) return {};
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJsonMap<T>(path: string, data: Record<string, T>) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}

export function makeActionCacheKey(pageUrl: string, operation: string, target: string): string {
  let scope = "unknown";
  try {
    const u = new URL(pageUrl);
    scope = `${u.origin}${u.pathname}`;
  } catch {
    scope = String(pageUrl || "unknown").split("?")[0];
  }
  return `${scope}|${operation}|${target.trim().toLowerCase()}`;
}

export function lookupActionCache(pageUrl: string, operation: string, target: string): CachedActionEntry | null {
  const map = readJsonMap<CachedActionEntry>(actionCachePath());
  return map[makeActionCacheKey(pageUrl, operation, target)] || null;
}

export function saveActionCache(pageUrl: string, operation: string, target: string, role: string, name: string) {
  const path = actionCachePath();
  const map = readJsonMap<CachedActionEntry>(path);
  const key = makeActionCacheKey(pageUrl, operation, target);
  const prev = map[key];
  map[key] = {
    role,
    name,
    hitCount: (prev?.hitCount || 0) + 1,
    updatedAt: Date.now(),
  };
  const keys = Object.keys(map);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys.sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0));
    for (const k of keys.slice(0, keys.length - MAX_CACHE_ENTRIES)) {
      delete map[k];
    }
  }
  writeJsonMap(path, map);
  cachedConfigDir = getConfigDir();
  cachedActionCount = Object.keys(map).length;
}

export function countActionCache(): number {
  const dir = getConfigDir();
  if (cachedActionCount !== null && cachedConfigDir === dir) {
    return cachedActionCount;
  }
  cachedConfigDir = dir;
  cachedActionCount = Object.keys(readJsonMap<CachedActionEntry>(actionCachePath())).length;
  return cachedActionCount;
}

export function clearActionCache(): number {
  const path = actionCachePath();
  const count = Object.keys(readJsonMap<CachedActionEntry>(path)).length;
  writeJsonMap(path, {});
  cachedConfigDir = getConfigDir();
  cachedActionCount = 0;
  return count;
}

export function saveMacro(name: string, steps: MacroStep[]): MacroRecord {
  const path = macrosPath();
  const map = readJsonMap<MacroRecord>(path);
  const rec: MacroRecord = { name, createdAt: Date.now(), steps };
  map[name] = rec;
  writeJsonMap(path, map);
  return rec;
}

export function getMacro(name: string): MacroRecord | null {
  const map = readJsonMap<MacroRecord>(macrosPath());
  return map[name] || null;
}

export function listMacros(): Array<{ name: string; stepCount: number; createdAt: number }> {
  const map = readJsonMap<MacroRecord>(macrosPath());
  return Object.values(map).map((m) => ({
    name: m.name,
    stepCount: m.steps?.length || 0,
    createdAt: m.createdAt,
  }));
}

export function deleteMacro(name: string): boolean {
  const path = macrosPath();
  const map = readJsonMap<MacroRecord>(path);
  if (!(name in map)) return false;
  delete map[name];
  writeJsonMap(path, map);
  return true;
}
