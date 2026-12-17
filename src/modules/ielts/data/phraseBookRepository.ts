import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";

export const PHRASE_CATEGORIES = ["vocab", "pattern", "mistake"] as const;
export type PhraseCategory = (typeof PHRASE_CATEGORIES)[number];

export const PHRASE_CATEGORY_LABEL: Record<PhraseCategory, string> = {
  vocab: "词汇替换",
  pattern: "句式",
  mistake: "易错点",
};

export interface PhraseEntry {
  id: string;
  category: PhraseCategory;
  content: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

interface PhraseRow {
  id: string;
  category: string;
  content: string;
  note: string;
  created_at: string;
  updated_at: string;
}

function toCategory(value: string): PhraseCategory {
  return PHRASE_CATEGORIES.includes(value as PhraseCategory)
    ? (value as PhraseCategory)
    : "mistake";
}

function toEntry(row: PhraseRow): PhraseEntry {
  return {
    id: row.id,
    category: toCategory(row.category),
    content: row.content,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listPhrases(): Promise<PhraseEntry[]> {
  const db = await getDatabase();
  const rows = await db.select<PhraseRow>(
    "SELECT id, category, content, note, created_at, updated_at FROM ielts_phrase_book ORDER BY updated_at DESC, id ASC",
  );
  return rows.map(toEntry);
}

export async function insertPhrase(input: {
  category: PhraseCategory;
  content: string;
  note?: string;
}): Promise<PhraseEntry> {
  const content = input.content.trim();
  if (!content) throw new Error("短语内容不能为空");
  const now = nowIso();
  const entry: PhraseEntry = {
    id: createId(),
    category: input.category,
    content,
    note: input.note?.trim() ?? "",
    createdAt: now,
    updatedAt: now,
  };
  const db = await getDatabase();
  await db.execute(
    `INSERT INTO ielts_phrase_book (id, category, content, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [entry.id, entry.category, entry.content, entry.note, now],
  );
  return entry;
}

export async function updatePhrase(
  id: string,
  input: { category: PhraseCategory; content: string; note: string },
): Promise<void> {
  const content = input.content.trim();
  if (!content) throw new Error("短语内容不能为空");
  const db = await getDatabase();
  await db.execute(
    "UPDATE ielts_phrase_book SET category = $1, content = $2, note = $3, updated_at = $4 WHERE id = $5",
    [input.category, content, input.note.trim(), nowIso(), id],
  );
}

export async function deletePhrase(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM ielts_phrase_book WHERE id = $1", [id]);
}
