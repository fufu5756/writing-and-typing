import { getDatabase } from "../../../shared/db/client";
import { nowIso } from "../../../shared/utils/id";

/** 小说区 AI 小窗口的开关、位置、大小、可见范围（§5.5.1：要记住），独立键，不混入全局设置 */
const PREFS_KEY = "novel_ai_window_v1";

export async function readAiWindowPrefsRaw(): Promise<string | null> {
  const db = await getDatabase();
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [
    PREFS_KEY,
  ]);
  return rows[0]?.value ?? null;
}

export async function writeAiWindowPrefsRaw(value: string): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
    [PREFS_KEY, value, nowIso()],
  );
}
