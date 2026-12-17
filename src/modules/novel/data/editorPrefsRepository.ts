import { getDatabase } from "../../../shared/db/client";
import { nowIso } from "../../../shared/utils/id";

/** 小说编辑器外观偏好只属于小说区，存在独立的键里，不与全局设置混写 */
const PREFS_KEY = "novel_editor_prefs_v1";

export async function readEditorPrefsRaw(): Promise<string | null> {
  const db = await getDatabase();
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [
    PREFS_KEY,
  ]);
  return rows[0]?.value ?? null;
}

export async function writeEditorPrefsRaw(value: string): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
    [PREFS_KEY, value, nowIso()],
  );
}
