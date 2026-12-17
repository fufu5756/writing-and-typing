import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";

/** recycle_bin 是公共表，各模块用 module 列区分，互不读取对方条目 */
export const NOVEL_RECYCLE_MODULE = "novel";

export type NovelRecycleItemType =
  "novel" | "chapter" | "character" | "setting_entry" | "author_note";

export interface RecycleRow {
  id: string;
  item_type: NovelRecycleItemType;
  item_id: string;
  payload: string;
  deleted_at: string;
}

export async function insertRecycleEntry(
  itemType: NovelRecycleItemType,
  itemId: string,
  payload: unknown,
): Promise<{ id: string; deletedAt: string }> {
  const db = await getDatabase();
  const id = createId();
  const deletedAt = nowIso();
  await db.execute(
    "INSERT INTO recycle_bin (id, item_type, item_id, payload, deleted_at, module) VALUES ($1, $2, $3, $4, $5, $6)",
    [id, itemType, itemId, JSON.stringify(payload), deletedAt, NOVEL_RECYCLE_MODULE],
  );
  return { id, deletedAt };
}

export async function listRecycleRows(): Promise<RecycleRow[]> {
  const db = await getDatabase();
  return db.select<RecycleRow>(
    "SELECT id, item_type, item_id, payload, deleted_at FROM recycle_bin WHERE module = $1 ORDER BY deleted_at DESC",
    [NOVEL_RECYCLE_MODULE],
  );
}

export async function getRecycleRow(id: string): Promise<RecycleRow | null> {
  const db = await getDatabase();
  const rows = await db.select<RecycleRow>(
    "SELECT id, item_type, item_id, payload, deleted_at FROM recycle_bin WHERE id = $1 AND module = $2",
    [id, NOVEL_RECYCLE_MODULE],
  );
  return rows[0] ?? null;
}

export async function listExpiredRecycleRows(cutoffIso: string): Promise<RecycleRow[]> {
  const db = await getDatabase();
  return db.select<RecycleRow>(
    "SELECT id, item_type, item_id, payload, deleted_at FROM recycle_bin WHERE module = $1 AND deleted_at < $2",
    [NOVEL_RECYCLE_MODULE, cutoffIso],
  );
}

export async function deleteRecycleRow(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM recycle_bin WHERE id = $1", [id]);
}
