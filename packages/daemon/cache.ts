import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG_DIR } from "../core/token.ts";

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

const ACTION_CACHE_PATH = join(CONFIG_DIR, "action-cache.json");
const MACROS_PATH = join(CONFIG_DIR, "macros.json");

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
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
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
  const map = readJsonMap<CachedActionEntry>(ACTION_CACHE_PATH);
  return map[makeActionCacheKey(pageUrl, operation, target)] || null;
}

export function saveActionCache(pageUrl: string, operation: string, target: string, role: string, name: string) {
  const map = readJsonMap<CachedActionEntry>(ACTION_CACHE_PATH);
  const key = makeActionCacheKey(pageUrl, operation, target);
  const prev = map[key];
  map[key] = {
    role,
    name,
    hitCount: (prev?.hitCount || 0) + 1,
    updatedAt: Date.now(),
  };
  writeJsonMap(ACTION_CACHE_PATH, map);
}

export function countActionCache(): number {
  return Object.keys(readJsonMap<CachedActionEntry>(ACTION_CACHE_PATH)).length;
}

export function clearActionCache(): number {
  const count = countActionCache();
  writeJsonMap(ACTION_CACHE_PATH, {});
  return count;
}

export function saveMacro(name: string, steps: MacroStep[]): MacroRecord {
  const map = readJsonMap<MacroRecord>(MACROS_PATH);
  const rec: MacroRecord = { name, createdAt: Date.now(), steps };
  map[name] = rec;
  writeJsonMap(MACROS_PATH, map);
  return rec;
}

export function getMacro(name: string): MacroRecord | null {
  const map = readJsonMap<MacroRecord>(MACROS_PATH);
  return map[name] || null;
}

export function listMacros(): Array<{ name: string; stepCount: number; createdAt: number }> {
  const map = readJsonMap<MacroRecord>(MACROS_PATH);
  return Object.values(map).map((m) => ({
    name: m.name,
    stepCount: m.steps?.length || 0,
    createdAt: m.createdAt,
  }));
}

export function deleteMacro(name: string): boolean {
  const map = readJsonMap<MacroRecord>(MACROS_PATH);
  if (!(name in map)) return false;
  delete map[name];
  writeJsonMap(MACROS_PATH, map);
  return true;
}
