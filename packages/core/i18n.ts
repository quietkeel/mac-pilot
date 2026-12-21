export type LocaleCode = "en" | "zh";

export function detectLocale(env: Record<string, string | undefined> = process.env): LocaleCode {
  const override = (env.MAC_PILOT_LANG || "").trim().toLowerCase();
  if (override.startsWith("zh")) return "zh";
  if (override.startsWith("en")) return "en";

  const candidate = (env.LC_ALL || env.LC_MESSAGES || env.LANG || "").trim().toLowerCase();
  if (candidate.startsWith("zh")) return "zh";
  return "en";
}

const MESSAGES = {
  en: {
    extNotConnected: (dir: string) =>
      `Chrome extension is not connected. Open chrome://extensions -> enable Developer mode -> Load unpacked: ${dir}`,
    extDisconnected: () => "Chrome extension disconnected",
  },
  zh: {
    extNotConnected: (dir: string) =>
      `Chrome 扩展未连接。请在 Chrome 打开 chrome://extensions → 开启开发者模式 → 加载 ${dir}`,
    extDisconnected: () => "Chrome 扩展已断开连接",
  },
} as const;

export function t(
  key: keyof (typeof MESSAGES)["en"],
  vars: { dir?: string } = {},
  env: Record<string, string | undefined> = process.env
): string {
  const locale = detectLocale(env);
  return MESSAGES[locale][key](vars.dir || "");
}
