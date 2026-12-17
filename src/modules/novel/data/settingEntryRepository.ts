import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { NovelSettingEntry, SettingEntryFields } from "../types";

interface SettingRow {
  id: string;
  novel_id: string;
  name: string;
  content: string;
  sort_order: number;
}

function toEntry(row: SettingRow): NovelSettingEntry {
  return {
    id: row.id,
    novelId: row.novel_id,
    name: row.name,
    content: row.content,
    sortOrder: row.sort_order,
  };
}

export async function listSettingEntries(novelId: string): Promise<NovelSettingEntry[]> {
  const db = await getDatabase();
  const rows = await db.select<SettingRow>(
    "SELECT id, novel_id, name, content, sort_order FROM novel_settings WHERE novel_id = $1 ORDER BY sort_order ASC, created_at ASC",
    [novelId],
  );
  return rows.map(toEntry);
}

export async function getSettingEntry(id: string): Promise<NovelSettingEntry | null> {
  const db = await getDatabase();
  const rows = await db.select<SettingRow>(
    "SELECT id, novel_id, name, content, sort_order FROM novel_settings WHERE id = $1",
    [id],
  );
  return rows[0] ? toEntry(rows[0]) : null;
}

export async function insertSettingEntry(
  novelId: string,
  fields: SettingEntryFields,
  sortOrder: number,
  id: string = createId(),
): Promise<NovelSettingEntry> {
  const db = await getDatabase();
  const now = nowIso();
  await db.execute(
    "INSERT INTO novel_settings (id, novel_id, name, content, sort_order, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)",
    [id, novelId, fields.name, fields.content, sortOrder, now],
  );
  return { id, novelId, sortOrder, ...fields };
}

export async function updateSettingEntryField(
  id: string,
  field: keyof SettingEntryFields,
  value: string,
): Promise<void> {
  const db = await getDatabase();
  const column = field === "name" ? "name" : "content";
  await db.execute(`UPDATE novel_settings SET ${column} = $1, updated_at = $2 WHERE id = $3`, [
    value,
    nowIso(),
    id,
  ]);
}

export async function updateSettingEntryOrder(orderedIds: string[]): Promise<void> {
  const db = await getDatabase();
  for (const [index, id] of orderedIds.entries()) {
    await db.execute("UPDATE novel_settings SET sort_order = $1 WHERE id = $2", [index, id]);
  }
}

export async function deleteSettingEntryRow(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM novel_settings WHERE id = $1", [id]);
}

export async function nextSettingEntrySortOrder(novelId: string): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ max_order: number | null }>(
    "SELECT MAX(sort_order) AS max_order FROM novel_settings WHERE novel_id = $1",
    [novelId],
  );
  return (rows[0]?.max_order ?? -1) + 1;
}
