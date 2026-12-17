import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { TypingPreset } from "../types";

interface PresetRow {
  id: string;
  name: string;
  content: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const COLUMNS = "id, name, content, created_at, updated_at, deleted_at";

function toPreset(row: PresetRow): TypingPreset {
  return {
    id: row.id,
    name: row.name,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export async function listPresetRows(deleted: boolean): Promise<TypingPreset[]> {
  const db = await getDatabase();
  const where = deleted ? "deleted_at IS NOT NULL" : "deleted_at IS NULL";
  const order = deleted ? "deleted_at DESC" : "updated_at DESC";
  const rows = await db.select<PresetRow>(
    `SELECT ${COLUMNS} FROM typing_presets WHERE ${where} ORDER BY ${order}`,
  );
  return rows.map(toPreset);
}

export async function getPresetRow(id: string): Promise<TypingPreset | null> {
  const db = await getDatabase();
  const rows = await db.select<PresetRow>(`SELECT ${COLUMNS} FROM typing_presets WHERE id = $1`, [
    id,
  ]);
  return rows[0] ? toPreset(rows[0]) : null;
}

export async function insertPresetRow(name: string, content: string): Promise<TypingPreset> {
  const db = await getDatabase();
  const now = nowIso();
  const preset: TypingPreset = {
    id: createId(),
    name,
    content,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.execute(
    "INSERT INTO typing_presets (id, name, content, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)",
    [preset.id, name, content, now],
  );
  return preset;
}

export async function updatePresetRow(
  id: string,
  fields: { name?: string; content?: string },
): Promise<void> {
  const db = await getDatabase();
  const current = await getPresetRow(id);
  if (!current) return;
  await db.execute(
    "UPDATE typing_presets SET name = $1, content = $2, updated_at = $3 WHERE id = $4",
    [fields.name ?? current.name, fields.content ?? current.content, nowIso(), id],
  );
}

export async function setPresetDeletedAt(id: string, deletedAt: string | null): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE typing_presets SET deleted_at = $1 WHERE id = $2", [deletedAt, id]);
}

export async function deletePresetRow(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM typing_presets WHERE id = $1", [id]);
}

export async function purgePresetsDeletedBefore(cutoffIso: string): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ id: string }>(
    "SELECT id FROM typing_presets WHERE deleted_at IS NOT NULL AND deleted_at < $1",
    [cutoffIso],
  );
  if (rows.length > 0) {
    await db.execute(
      "DELETE FROM typing_presets WHERE deleted_at IS NOT NULL AND deleted_at < $1",
      [cutoffIso],
    );
  }
  return rows.length;
}
