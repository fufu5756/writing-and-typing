import { getDatabase } from "../db/client";
import { DEFAULT_APP_TITLE, LEGACY_DEFAULT_APP_TITLE } from "../constants";
import { isColorMode } from "../theme/colorMode";
import { createDefaultSettings, type AppSettings } from "./types";

const SETTINGS_KEY = "app_settings_v1";

export type LoadSettingsResult =
  | { status: "ok"; settings: AppSettings }
  | {
      status: "corrupt";
      /** 仅用于界面展示的临时默认值，绝不能写回覆盖原数据 */
      settings: AppSettings;
      warning: string;
      preservedRaw: string;
    }
  | { status: "empty"; settings: AppSettings };

function mergeWithDefaults(parsed: Partial<AppSettings>): AppSettings {
  const defaults = createDefaultSettings();
  return {
    ...defaults,
    ...parsed,
    providers: {
      ...defaults.providers,
      ...(parsed.providers ?? {}),
    },
    colorMode: isColorMode(parsed.colorMode) ? parsed.colorMode : defaults.colorMode,
  };
}

/**
 * 设置持久化（计划书 §8 / §16.1）。
 * JSON 损坏时：保留库中原数据，返回警告，禁止静默覆盖 API Key。
 */
export async function loadSettings(): Promise<LoadSettingsResult> {
  const db = await getDatabase();
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [
    SETTINGS_KEY,
  ]);
  const raw = rows[0]?.value;
  if (!raw) {
    return { status: "empty", settings: createDefaultSettings() };
  }
  let parsed: Partial<AppSettings>;
  let settings: AppSettings;
  try {
    parsed = JSON.parse(raw) as Partial<AppSettings>;
    settings = mergeWithDefaults(parsed);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      status: "corrupt",
      settings: createDefaultSettings(),
      preservedRaw: raw,
      warning: `设置数据无法解析（${detail}）。已保留原数据，不会覆盖已保存的 API Key。可尝试修复 JSON，或确认后重置为默认设置。`,
    };
  }

  if (parsed.appTitle === LEGACY_DEFAULT_APP_TITLE) {
    parsed.appTitle = DEFAULT_APP_TITLE;
    await db.execute("UPDATE app_settings SET value = $1, updated_at = $2 WHERE key = $3", [
      JSON.stringify(parsed),
      new Date().toISOString(),
      SETTINGS_KEY,
    ]);
    settings = { ...settings, appTitle: DEFAULT_APP_TITLE };
  }

  return { status: "ok", settings };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
    [SETTINGS_KEY, JSON.stringify(settings), new Date().toISOString()],
  );
}

/**
 * §16.3.7：备份文件里不能有 API Key。返回去掉 Key 的设置 JSON；原数据无法解析时返回 null（整行不进备份）。
 */
export function stripSecretsFromSettingsJson(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    if (parsed.providers && typeof parsed.providers === "object") {
      for (const provider of Object.values(parsed.providers)) {
        if (provider && typeof provider === "object") provider.apiKey = "";
      }
    }
    return JSON.stringify(parsed);
  } catch {
    return null;
  }
}

export const SETTINGS_STORAGE_KEY = SETTINGS_KEY;

/** 用户明确确认后，用新设置覆盖损坏数据 */
export async function overwriteCorruptedSettings(settings: AppSettings): Promise<void> {
  await saveSettings(settings);
}
