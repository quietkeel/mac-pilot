import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const DEFAULT_PORT = Number(
  process.env.MAC_PILOT_PORT || process.env.AGY_CHROME_BRIDGE_PORT || 19222
);

export const PROJECT_ROOT = process.env.MAC_PILOT_PROJECT_ROOT || resolve(import.meta.dir, "../..");
export const APP_BUNDLE_PATH = `${PROJECT_ROOT}/dist/MacPilot.app`;
export const APP_BUNDLE_BIN = `${APP_BUNDLE_PATH}/Contents/MacOS/mac-pilot-desktop`;
export const RAW_DESKTOP_BIN = `${PROJECT_ROOT}/packages/desktop-swift/.build/release/mac-pilot-desktop`;
export const DESKTOP_BIN = existsSync(APP_BUNDLE_BIN) ? APP_BUNDLE_BIN : RAW_DESKTOP_BIN;
export const EXTENSION_DIR = `${PROJECT_ROOT}/packages/chrome-extension`;
export const EXTENSION_ID = "mkljbngjimaenbdmgpnmhjpihflmnkoa";
export const NATIVE_HOST_NAME = "com.mac_pilot.chrome_bridge";
export const NATIVE_HOST_BIN = `${PROJECT_ROOT}/packages/native-host/mac-pilot-native-host`;
export const LEGACY_EXTENSION_DIR = process.env.MAC_PILOT_LEGACY_EXTENSION_DIR || "";

export interface HealthResponse {
  ok: boolean;
  version: string;
  extensionConnected: boolean;
  desktopEngineReady: boolean;
  pid: number;
  port: number;
}

export interface RpcRequest {
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface RpcResponse<T = unknown> {
  ok: boolean;
  result?: T;
  error?: string;
}

export type SemanticOperation = "click" | "type" | "find";

export interface SemanticActParams {
  tabId?: number;
  target: string;
  operation?: SemanticOperation;
  text?: string;
  clear?: boolean;
  screenshot_after?: boolean;
}
