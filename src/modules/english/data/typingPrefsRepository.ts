import { getDatabase } from "../../../shared/db/client";
import { nowIso } from "../../../shared/utils/id";

/** 英文打字区自己的键，不混入全局设置 */
export const TYPING_PREFS_KEY = "english_typing_prefs_v1";
/** 测速设置页里还没开始测试的预设内容（自动保存，§10「所有输入自动保存」） */
export const TYPING_DRAFT_KEY = "english_typing_draft_v1";
/** 横线本的字体、字号、上次看的页 */
export const FREE_PRACTICE_PREFS_KEY = "english_free_practice_prefs_v1";

export async function readEnglishSetting(key: string): Promise<string | null> {
  const db = await getDatabase();
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [
    key,
  ]);
  return rows[0]?.value ?? null;
}

export async function writeEnglishSetting(key: string, value: string): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
    [key, value, nowIso()],
  );
}
