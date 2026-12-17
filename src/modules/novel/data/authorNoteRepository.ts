import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { AuthorNote, AuthorNoteFields, AuthorNoteSource } from "../types";

interface NoteRow {
  id: string;
  novel_id: string | null;
  chapter_id: string | null;
  content: string;
  original_quote: string;
  status: AuthorNote["status"];
  source: AuthorNoteSource;
  message_id: string | null;
  target_chapter_id: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  "id, novel_id, chapter_id, content, original_quote, status, source, message_id, target_chapter_id, created_at, updated_at";

function toNote(row: NoteRow): AuthorNote {
  return {
    id: row.id,
    novelId: row.novel_id,
    chapterId: row.chapter_id,
    content: row.content,
    originalQuote: row.original_quote,
    status: row.status,
    source: row.source,
    messageId: row.message_id,
    targetChapterId: row.target_chapter_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 按记录时间先后 */
export async function listAuthorNotes(): Promise<AuthorNote[]> {
  const db = await getDatabase();
  const rows = await db.select<NoteRow>(
    `SELECT ${COLUMNS} FROM novel_author_notes WHERE deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
  );
  return rows.map(toNote);
}

export async function getAuthorNote(
  id: string,
  includeDeleted = false,
): Promise<AuthorNote | null> {
  const db = await getDatabase();
  const rows = await db.select<NoteRow>(
    `SELECT ${COLUMNS} FROM novel_author_notes WHERE id = $1 ${includeDeleted ? "" : "AND deleted_at IS NULL"}`,
    [id],
  );
  return rows[0] ? toNote(rows[0]) : null;
}

export async function insertAuthorNote(
  fields: AuthorNoteFields & { source: AuthorNoteSource; messageId: string | null },
): Promise<AuthorNote> {
  const db = await getDatabase();
  const now = nowIso();
  const note: AuthorNote = {
    id: createId(),
    ...fields,
    targetChapterId: fields.targetChapterId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await db.execute(
    `INSERT INTO novel_author_notes (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      note.id,
      note.novelId,
      note.chapterId,
      note.content,
      note.originalQuote,
      note.status,
      note.source,
      note.messageId,
      note.targetChapterId,
      note.createdAt,
      note.updatedAt,
    ],
  );
  return note;
}

export async function updateAuthorNote(
  id: string,
  fields: Partial<AuthorNoteFields>,
): Promise<void> {
  const db = await getDatabase();
  const current = await getAuthorNote(id);
  if (!current) return;
  const next = { ...current, ...fields };
  await db.execute(
    `UPDATE novel_author_notes SET novel_id = $1, chapter_id = $2, content = $3, original_quote = $4,
       status = $5, target_chapter_id = $6, updated_at = $7 WHERE id = $8`,
    [
      next.novelId,
      next.chapterId,
      next.content,
      next.originalQuote,
      next.status,
      next.targetChapterId ?? null,
      nowIso(),
      id,
    ],
  );
}

export async function setAuthorNoteDeletedAt(id: string, deletedAt: string | null): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE novel_author_notes SET deleted_at = $1 WHERE id = $2", [deletedAt, id]);
}

export async function hardDeleteAuthorNote(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM novel_author_notes WHERE id = $1", [id]);
}
