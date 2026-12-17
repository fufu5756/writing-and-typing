import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { CharacterFields, NovelCharacter } from "../types";

interface CharacterRow {
  id: string;
  novel_id: string;
  name: string;
  role: string;
  appearance: string;
  personality: string;
  background: string;
  relationships: string;
  notes: string;
  sort_order: number;
}

const FIELD_COLUMNS: Record<keyof CharacterFields, string> = {
  name: "name",
  role: "role",
  appearance: "appearance",
  personality: "personality",
  background: "background",
  relationships: "relationships",
  notes: "notes",
};

function toCharacter(row: CharacterRow): NovelCharacter {
  return {
    id: row.id,
    novelId: row.novel_id,
    name: row.name,
    role: row.role,
    appearance: row.appearance,
    personality: row.personality,
    background: row.background,
    relationships: row.relationships,
    notes: row.notes,
    sortOrder: row.sort_order,
  };
}

export const EMPTY_CHARACTER_FIELDS: CharacterFields = {
  name: "",
  role: "",
  appearance: "",
  personality: "",
  background: "",
  relationships: "",
  notes: "",
};

export async function listCharacters(novelId: string): Promise<NovelCharacter[]> {
  const db = await getDatabase();
  const rows = await db.select<CharacterRow>(
    "SELECT * FROM novel_characters WHERE novel_id = $1 ORDER BY sort_order ASC, created_at ASC",
    [novelId],
  );
  return rows.map(toCharacter);
}

export async function getCharacter(id: string): Promise<NovelCharacter | null> {
  const db = await getDatabase();
  const rows = await db.select<CharacterRow>("SELECT * FROM novel_characters WHERE id = $1", [id]);
  return rows[0] ? toCharacter(rows[0]) : null;
}

export async function insertCharacter(
  novelId: string,
  fields: CharacterFields,
  sortOrder: number,
  id: string = createId(),
): Promise<NovelCharacter> {
  const db = await getDatabase();
  const now = nowIso();
  await db.execute(
    `INSERT INTO novel_characters
       (id, novel_id, name, role, appearance, personality, background, relationships, notes, sort_order, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
    [
      id,
      novelId,
      fields.name,
      fields.role,
      fields.appearance,
      fields.personality,
      fields.background,
      fields.relationships,
      fields.notes,
      sortOrder,
      now,
    ],
  );
  return { id, novelId, sortOrder, ...fields };
}

export async function updateCharacterField(
  id: string,
  field: keyof CharacterFields,
  value: string,
): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `UPDATE novel_characters SET ${FIELD_COLUMNS[field]} = $1, updated_at = $2 WHERE id = $3`,
    [value, nowIso(), id],
  );
}

export async function updateCharacterOrder(orderedIds: string[]): Promise<void> {
  const db = await getDatabase();
  for (const [index, id] of orderedIds.entries()) {
    await db.execute("UPDATE novel_characters SET sort_order = $1 WHERE id = $2", [index, id]);
  }
}

export async function deleteCharacterRow(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM novel_characters WHERE id = $1", [id]);
}

export async function nextCharacterSortOrder(novelId: string): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ max_order: number | null }>(
    "SELECT MAX(sort_order) AS max_order FROM novel_characters WHERE novel_id = $1",
    [novelId],
  );
  return (rows[0]?.max_order ?? -1) + 1;
}
