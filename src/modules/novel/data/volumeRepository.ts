import { getDatabase } from "../../../shared/db/client";

/** 卷（§5.3 预留）：目前只读，用于 AI 上下文里的目录结构 */
export async function listVolumes(novelId: string): Promise<Array<{ id: string; title: string }>> {
  const db = await getDatabase();
  return db.select<{ id: string; title: string }>(
    "SELECT id, title FROM novel_volumes WHERE novel_id = $1 ORDER BY sort_order ASC, created_at ASC",
    [novelId],
  );
}
