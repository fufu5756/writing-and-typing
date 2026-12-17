import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { ChapterMeta, ChapterWithContent } from "../types";

interface ChapterMetaRow {
  id: string;
  novel_id: string;
  volume_id: string | null;
  title: string;
  sort_order: number;
  word_count: number;
  updated_at: string;
}

function toMeta(row: ChapterMetaRow): ChapterMeta {
  return {
    id: row.id,
    novelId: row.novel_id,
    volumeId: row.volume_id,
    title: row.title,
    sortOrder: row.sort_order,
    wordCount: row.word_count,
    updatedAt: row.updated_at,
  };
}

const META_COLUMNS = "id, novel_id, volume_id, title, sort_order, word_count, updated_at";

export interface ChapterOutlineRow {
  id: string;
  title: string;
  wordCount: number;
  summary: string | null;
  summaryStale: boolean;
}

/** 全书大纲：标题、字数、摘要，不读正文 */
export async function listChapterOutlineRows(novelId: string): Promise<ChapterOutlineRow[]> {
  const db = await getDatabase();
  const rows = await db.select<{
    id: string;
    title: string;
    word_count: number;
    summary: string | null;
    summary_stale: number;
  }>(
    `SELECT id, title, word_count, summary, summary_stale FROM novel_chapters
     WHERE novel_id = $1 AND deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
    [novelId],
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    wordCount: row.word_count,
    summary: row.summary,
    summaryStale: row.summary_stale === 1,
  }));
}

/** 目录列表不读正文（§11：几十万字也要快） */
export async function listChapterMetas(novelId: string): Promise<ChapterMeta[]> {
  const db = await getDatabase();
  const rows = await db.select<ChapterMetaRow>(
    `SELECT ${META_COLUMNS} FROM novel_chapters
     WHERE novel_id = $1 AND deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
    [novelId],
  );
  return rows.map(toMeta);
}

export async function getChapterMeta(
  id: string,
  includeDeleted = false,
): Promise<ChapterMeta | null> {
  const db = await getDatabase();
  const rows = await db.select<ChapterMetaRow>(
    `SELECT ${META_COLUMNS} FROM novel_chapters WHERE id = $1 ${includeDeleted ? "" : "AND deleted_at IS NULL"}`,
    [id],
  );
  return rows[0] ? toMeta(rows[0]) : null;
}

export async function getChapterContent(id: string): Promise<string | null> {
  const db = await getDatabase();
  const rows = await db.select<{ content: string }>(
    "SELECT content FROM novel_chapters WHERE id = $1",
    [id],
  );
  return rows[0]?.content ?? null;
}

/** 全书查找 / 替换用：按目录顺序读取所有章节正文 */
export async function listChaptersWithContent(novelId: string): Promise<ChapterWithContent[]> {
  const db = await getDatabase();
  return db.select<ChapterWithContent>(
    `SELECT id, title, content FROM novel_chapters
     WHERE novel_id = $1 AND deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
    [novelId],
  );
}

export interface ChapterForAi extends ChapterWithContent {
  novelId: string;
  volumeId: string | null;
  summary: string | null;
  summaryStale: boolean;
  updatedAt: string;
}

interface ChapterForAiRow extends ChapterWithContent {
  novel_id: string;
  volume_id: string | null;
  summary: string | null;
  summary_stale: number;
  updated_at: string;
}

function toChapterForAi(row: ChapterForAiRow): ChapterForAi {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    novelId: row.novel_id,
    volumeId: row.volume_id,
    summary: row.summary,
    summaryStale: row.summary_stale === 1,
    updatedAt: row.updated_at,
  };
}

/** AI 上下文用：按目录顺序读取所有章节正文、所属卷和摘要 */
export async function listChaptersForAi(novelId: string): Promise<ChapterForAi[]> {
  const db = await getDatabase();
  const rows = await db.select<ChapterForAiRow>(
    `SELECT id, title, content, novel_id, volume_id, summary, summary_stale, updated_at FROM novel_chapters
     WHERE novel_id = $1 AND deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
    [novelId],
  );
  return rows.map(toChapterForAi);
}

export async function getChapterForAi(id: string): Promise<ChapterForAi | null> {
  const db = await getDatabase();
  const rows = await db.select<ChapterForAiRow>(
    `SELECT id, title, content, novel_id, volume_id, summary, summary_stale, updated_at FROM novel_chapters
     WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  return rows[0] ? toChapterForAi(rows[0]) : null;
}

/** 有正文但摘要缺失或已过期的章节（所属小说未删除），最久未改的在前 */
export async function listChaptersNeedingSummary(): Promise<
  Array<{ id: string; novelId: string; updatedAt: string }>
> {
  const db = await getDatabase();
  const rows = await db.select<{ id: string; novel_id: string; updated_at: string }>(
    `SELECT c.id, c.novel_id, c.updated_at FROM novel_chapters c
     JOIN novels n ON n.id = c.novel_id
     WHERE c.deleted_at IS NULL AND n.deleted_at IS NULL
       AND (c.summary_stale = 1 OR c.summary IS NULL) AND length(trim(c.content)) > 0
     ORDER BY c.updated_at ASC`,
  );
  return rows.map((row) => ({ id: row.id, novelId: row.novel_id, updatedAt: row.updated_at }));
}

/**
 * 写入摘要；只有生成期间正文没有再改动（updated_at 未变）才标为最新。
 * 返回是否写入。
 */
export async function setChapterSummary(
  id: string,
  summary: string,
  expectedUpdatedAt: string,
): Promise<boolean> {
  const db = await getDatabase();
  await db.execute(
    "UPDATE novel_chapters SET summary = $1, summary_stale = 0 WHERE id = $2 AND updated_at = $3",
    [summary, id, expectedUpdatedAt],
  );
  const rows = await db.select<{ summary: string | null; summary_stale: number }>(
    "SELECT summary, summary_stale FROM novel_chapters WHERE id = $1",
    [id],
  );
  return rows[0]?.summary === summary && rows[0]?.summary_stale === 0;
}

export async function nextChapterSortOrder(novelId: string): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ max_order: number | null }>(
    "SELECT MAX(sort_order) AS max_order FROM novel_chapters WHERE novel_id = $1",
    [novelId],
  );
  return (rows[0]?.max_order ?? -1) + 1;
}

export async function insertChapter(
  novelId: string,
  title: string,
  sortOrder: number,
): Promise<ChapterMeta> {
  const db = await getDatabase();
  const now = nowIso();
  const id = createId();
  await db.execute(
    `INSERT INTO novel_chapters (id, novel_id, volume_id, title, content, sort_order, word_count, created_at, updated_at)
     VALUES ($1, $2, NULL, $3, '', $4, 0, $5, $5)`,
    [id, novelId, title, sortOrder, now],
  );
  return { id, novelId, volumeId: null, title, sortOrder, wordCount: 0, updatedAt: now };
}

/** 正文写入：同时更新字数，并标记摘要需要重算（阶段 4 使用） */
export async function updateChapterContent(
  id: string,
  content: string,
  wordCount: number,
): Promise<string> {
  const db = await getDatabase();
  const now = nowIso();
  await db.execute(
    "UPDATE novel_chapters SET content = $1, word_count = $2, summary_stale = 1, updated_at = $3 WHERE id = $4",
    [content, wordCount, now, id],
  );
  return now;
}

export async function updateChapterTitle(id: string, title: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE novel_chapters SET title = $1, updated_at = $2 WHERE id = $3", [
    title,
    nowIso(),
    id,
  ]);
}

export async function updateChapterOrder(orderedIds: string[]): Promise<void> {
  const db = await getDatabase();
  for (const [index, id] of orderedIds.entries()) {
    await db.execute("UPDATE novel_chapters SET sort_order = $1 WHERE id = $2", [index, id]);
  }
}

export async function setChapterDeletedAt(id: string, deletedAt: string | null): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE novel_chapters SET deleted_at = $1 WHERE id = $2", [deletedAt, id]);
}

export async function hardDeleteChapter(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM novel_chapters WHERE id = $1", [id]);
}
