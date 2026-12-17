import { getDatabase } from "../../../shared/db/client";
import { nowIso } from "../../../shared/utils/id";

/** 雅思区自己的键，不混入全局设置 */
export const IELTS_EDITOR_PREFS_KEY = "ielts_editor_prefs_v1";
export const IELTS_AI_WINDOW_PREFS_KEY = "ielts_ai_window_v1";

export async function readIeltsSetting(key: string): Promise<string | null> {
  const db = await getDatabase();
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [
    key,
  ]);
  return rows[0]?.value ?? null;
}

export async function writeIeltsSetting(key: string, value: string): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
    [key, value, nowIso()],
  );
}
