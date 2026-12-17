import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { Novel, NovelSummary } from "../types";

interface NovelRow {
  id: string;
  title: string;
  cover_file: string | null;
  synopsis: string;
  created_at: string;
  updated_at: string;
}

interface NovelSummaryRow extends NovelRow {
  total_words: number | null;
  chapter_count: number | null;
}

function toNovel(row: NovelRow): Novel {
  return {
    id: row.id,
    title: row.title,
    coverFile: row.cover_file,
    synopsis: row.synopsis,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const NOVEL_COLUMNS = "n.id, n.title, n.cover_file, n.synopsis, n.created_at, n.updated_at";

export async function listNovelSummaries(): Promise<NovelSummary[]> {
  const db = await getDatabase();
  const rows = await db.select<NovelSummaryRow>(
    `SELECT ${NOVEL_COLUMNS},
       (SELECT SUM(c.word_count) FROM novel_chapters c WHERE c.novel_id = n.id AND c.deleted_at IS NULL) AS total_words,
       (SELECT COUNT(*) FROM novel_chapters c WHERE c.novel_id = n.id AND c.deleted_at IS NULL) AS chapter_count
     FROM novels n
     WHERE n.deleted_at IS NULL
     ORDER BY n.updated_at DESC`,
  );
  return rows.map((row) => ({
    ...toNovel(row),
    totalWords: row.total_words ?? 0,
    chapterCount: row.chapter_count ?? 0,
  }));
}

export async function countActiveNovels(): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ total: number }>(
    "SELECT COUNT(*) AS total FROM novels WHERE deleted_at IS NULL",
  );
  return rows[0]?.total ?? 0;
}

/** 包含已在回收站的小说（回收站恢复时要用） */
export async function getNovel(id: string, includeDeleted = false): Promise<Novel | null> {
  const db = await getDatabase();
  const rows = await db.select<NovelRow>(
    `SELECT ${NOVEL_COLUMNS} FROM novels n WHERE n.id = $1 ${includeDeleted ? "" : "AND n.deleted_at IS NULL"}`,
    [id],
  );
  return rows[0] ? toNovel(rows[0]) : null;
}

export async function isNovelDeleted(id: string): Promise<boolean> {
  const db = await getDatabase();
  const rows = await db.select<{ deleted_at: string | null }>(
    "SELECT deleted_at FROM novels WHERE id = $1",
    [id],
  );
  return rows[0]?.deleted_at != null;
}

export async function insertNovel(title: string): Promise<Novel> {
  const db = await getDatabase();
  const now = nowIso();
  const novel: Novel = {
    id: createId(),
    title,
    coverFile: null,
    synopsis: "",
    createdAt: now,
    updatedAt: now,
  };
  await db.execute(
    "INSERT INTO novels (id, title, cover_file, synopsis, created_at, updated_at) VALUES ($1, $2, NULL, '', $3, $3)",
    [novel.id, novel.title, now],
  );
  return novel;
}

export async function updateNovelFields(
  id: string,
  fields: Partial<Pick<Novel, "title" | "synopsis" | "coverFile">>,
): Promise<void> {
  const db = await getDatabase();
  const assignments: string[] = [];
  const values: unknown[] = [];
  if (fields.title !== undefined) {
    values.push(fields.title);
    assignments.push(`title = $${values.length}`);
  }
  if (fields.synopsis !== undefined) {
    values.push(fields.synopsis);
    assignments.push(`synopsis = $${values.length}`);
  }
  if (fields.coverFile !== undefined) {
    values.push(fields.coverFile);
    assignments.push(`cover_file = $${values.length}`);
  }
  values.push(nowIso());
  assignments.push(`updated_at = $${values.length}`);
  values.push(id);
  await db.execute(
    `UPDATE novels SET ${assignments.join(", ")} WHERE id = $${values.length}`,
    values,
  );
}

export async function touchNovel(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE novels SET updated_at = $1 WHERE id = $2", [nowIso(), id]);
}

export async function setNovelDeletedAt(id: string, deletedAt: string | null): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE novels SET deleted_at = $1 WHERE id = $2", [deletedAt, id]);
}

/** 物理删除（仅回收站「彻底删除」或 30 天过期清理）；人物、设定、章节、快照级联删除 */
export async function hardDeleteNovel(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM novels WHERE id = $1", [id]);
}
