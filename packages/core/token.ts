import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export function getConfigDir(): string {
  return process.env.MAC_PILOT_CONFIG_DIR || join(homedir(), ".config", "mac-pilot");
}

export function getTokenPath(): string {
  return join(getConfigDir(), "token");
}

export const CONFIG_DIR = getConfigDir();
export const TOKEN_PATH = getTokenPath();

export function getOrCreateToken(): string {
  const tokenPath = getTokenPath();
  if (existsSync(tokenPath)) {
    const existing = readFileSync(tokenPath, "utf8").trim();
    if (existing.length >= 32) return existing;
  }
  mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("hex");
  writeFileSync(tokenPath, token + "\n", { mode: 0o600 });
  try {
    chmodSync(tokenPath, 0o600);
  } catch {}
  return token;
}

export function readTokenIfPresent(): string | null {
  try {
    const tokenPath = getTokenPath();
    if (!existsSync(tokenPath)) return null;
    const val = readFileSync(tokenPath, "utf8").trim();
    return val.length >= 32 ? val : null;
  } catch {
    return null;
  }
}
