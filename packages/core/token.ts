import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export const CONFIG_DIR = join(homedir(), ".config", "mac-pilot");
export const TOKEN_PATH = join(CONFIG_DIR, "token");

export function getOrCreateToken(): string {
  if (existsSync(TOKEN_PATH)) {
    const existing = readFileSync(TOKEN_PATH, "utf8").trim();
    if (existing.length >= 32) return existing;
  }
  mkdirSync(dirname(TOKEN_PATH), { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("hex");
  writeFileSync(TOKEN_PATH, token + "\n", { mode: 0o600 });
  try {
    chmodSync(TOKEN_PATH, 0o600);
  } catch {}
  return token;
}

export function readTokenIfPresent(): string | null {
  try {
    if (!existsSync(TOKEN_PATH)) return null;
    const val = readFileSync(TOKEN_PATH, "utf8").trim();
    return val.length >= 32 ? val : null;
  } catch {
    return null;
  }
}
