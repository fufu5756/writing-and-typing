import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { ChapterRevision, ChapterRevisionMeta, RevisionReason } from "../types";

interface RevisionRow {
  id: string;
  chapter_id: string;
  reason: RevisionReason;
  word_count: number;
  created_at: string;
  content?: string;
}

function toMeta(row: RevisionRow): ChapterRevisionMeta {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    reason: row.reason,
    wordCount: row.word_count,
    createdAt: row.created_at,
  };
}

export async function insertRevision(
  chapterId: string,
  content: string,
  wordCount: number,
  reason: RevisionReason,
): Promise<ChapterRevisionMeta> {
  const db = await getDatabase();
  const meta: ChapterRevisionMeta = {
    id: createId(),
    chapterId,
    reason,
    wordCount,
    createdAt: nowIso(),
  };
  await db.execute(
    "INSERT INTO chapter_revisions (id, chapter_id, content, word_count, reason, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [meta.id, chapterId, content, wordCount, reason, meta.createdAt],
  );
  return meta;
}

/** 新的在前 */
export async function listRevisionMetas(chapterId: string): Promise<ChapterRevisionMeta[]> {
  const db = await getDatabase();
  const rows = await db.select<RevisionRow>(
    "SELECT id, chapter_id, reason, word_count, created_at FROM chapter_revisions WHERE chapter_id = $1 ORDER BY created_at DESC",
    [chapterId],
  );
  return rows.map(toMeta);
}

export async function getRevision(id: string): Promise<ChapterRevision | null> {
  const db = await getDatabase();
  const rows = await db.select<Required<RevisionRow>>(
    "SELECT id, chapter_id, reason, word_count, created_at, content FROM chapter_revisions WHERE id = $1",
    [id],
  );
  const row = rows[0];
  return row ? { ...toMeta(row), content: row.content } : null;
}

export async function getLatestRevisionContent(chapterId: string): Promise<string | null> {
  const db = await getDatabase();
  const rows = await db.select<{ content: string }>(
    "SELECT content FROM chapter_revisions WHERE chapter_id = $1 ORDER BY created_at DESC LIMIT 1",
    [chapterId],
  );
  return rows[0]?.content ?? null;
}

export async function deleteRevisions(ids: string[]): Promise<void> {
  const db = await getDatabase();
  for (const id of ids) {
    await db.execute("DELETE FROM chapter_revisions WHERE id = $1", [id]);
  }
}
