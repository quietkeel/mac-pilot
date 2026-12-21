import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { detectLocale, t } from "../packages/core/i18n.ts";
import { PROJECT_ROOT } from "../packages/core/protocol.ts";

describe("Localization (en & zh_CN)", () => {
  test("detectLocale respects MAC_PILOT_LANG and POSIX LANG", () => {
    expect(detectLocale({ MAC_PILOT_LANG: "en" })).toBe("en");
    expect(detectLocale({ MAC_PILOT_LANG: "zh" })).toBe("zh");
    expect(detectLocale({ LANG: "zh_CN.UTF-8" })).toBe("zh");
    expect(detectLocale({ LANG: "en_US.UTF-8" })).toBe("en");
    expect(detectLocale({})).toBe("en");
  });

  test("daemon i18n messages render idiomatic en and zh strings", () => {
    expect(t("extNotConnected", { dir: "/tmp/ext" }, { MAC_PILOT_LANG: "en" })).toContain(
      "Chrome extension is not connected"
    );
    expect(t("extNotConnected", { dir: "/tmp/ext" }, { MAC_PILOT_LANG: "zh" })).toContain(
      "Chrome 扩展未连接"
    );
    expect(t("extDisconnected", {}, { MAC_PILOT_LANG: "en" })).toBe("Chrome extension disconnected");
    expect(t("extDisconnected", {}, { MAC_PILOT_LANG: "zh" })).toBe("Chrome 扩展已断开连接");
  });

  test("Chrome extension _locales/en and _locales/zh_CN share identical keys and manifest declares default_locale", () => {
    const extDir = join(PROJECT_ROOT, "packages/chrome-extension");
    const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
    expect(manifest.default_locale).toBe("en");
    expect(manifest.name).toBe("__MSG_extName__");
    expect(manifest.description).toBe("__MSG_extDescription__");

    const en = JSON.parse(readFileSync(join(extDir, "_locales/en/messages.json"), "utf8")) as Record<
      string,
      { message: string }
    >;
    const zh = JSON.parse(readFileSync(join(extDir, "_locales/zh_CN/messages.json"), "utf8")) as Record<
      string,
      { message: string }
    >;

    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zh).sort();
    expect(enKeys).toEqual(zhKeys);
    for (const k of enKeys) {
      expect(en[k].message.trim().length).toBeGreaterThan(0);
      expect(zh[k].message.trim().length).toBeGreaterThan(0);
    }

    const popupJs = readFileSync(join(extDir, "popup.js"), "utf8");
    expect(popupJs).not.toContain('includes("暂停")');
  });
});
