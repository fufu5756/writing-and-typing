import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { IeltsEssay, IeltsEssaySummary, IeltsTaskType } from "../types";

interface EssayRow {
  id: string;
  task_type: IeltsTaskType;
  title: string;
  topic: string;
  content?: string;
  word_count: number;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const SUMMARY_COLUMNS =
  "id, task_type, title, topic, word_count, reviewed_at, created_at, updated_at, deleted_at";

function toSummary(row: EssayRow): IeltsEssaySummary {
  return {
    id: row.id,
    taskType: row.task_type,
    title: row.title,
    topic: row.topic,
    wordCount: row.word_count,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export async function insertEssay(params: {
  taskType: IeltsTaskType;
  topic: string;
  title?: string;
}): Promise<IeltsEssay> {
  const db = await getDatabase();
  const now = nowIso();
  const essay: IeltsEssay = {
    id: createId(),
    taskType: params.taskType,
    title: params.title?.trim() ?? "",
    topic: params.topic,
    content: "",
    wordCount: 0,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.execute(
    `INSERT INTO ielts_essays (id, task_type, title, topic, content, word_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [essay.id, essay.taskType, essay.title, essay.topic, "", 0, now, now],
  );
  return essay;
}

export async function getEssay(id: string): Promise<IeltsEssay | null> {
  const db = await getDatabase();
  const rows = await db.select<EssayRow>(
    `SELECT ${SUMMARY_COLUMNS}, content FROM ielts_essays WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? { ...toSummary(row), content: row.content ?? "" } : null;
}

/** deleted = true 时列出「最近删除」 */
export async function listEssays(deleted: boolean): Promise<IeltsEssaySummary[]> {
  const db = await getDatabase();
  const rows = await db.select<EssayRow>(
    deleted
      ? `SELECT ${SUMMARY_COLUMNS} FROM ielts_essays WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
      : `SELECT ${SUMMARY_COLUMNS} FROM ielts_essays WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC`,
  );
  return rows.map(toSummary);
}

export async function countEssays(): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM ielts_essays WHERE deleted_at IS NULL",
  );
  return rows[0]?.n ?? 0;
}

export async function updateEssayContent(
  id: string,
  content: string,
  wordCount: number,
): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "UPDATE ielts_essays SET content = $1, word_count = $2, updated_at = $3 WHERE id = $4",
    [content, wordCount, nowIso(), id],
  );
}

export async function updateEssayFields(
  id: string,
  fields: { title?: string; topic?: string; taskType?: IeltsTaskType },
): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  if (fields.title !== undefined) {
    await db.execute("UPDATE ielts_essays SET title = $1, updated_at = $2 WHERE id = $3", [
      fields.title,
      now,
      id,
    ]);
  }
  if (fields.topic !== undefined) {
    await db.execute("UPDATE ielts_essays SET topic = $1, updated_at = $2 WHERE id = $3", [
      fields.topic,
      now,
      id,
    ]);
  }
  if (fields.taskType !== undefined) {
    await db.execute("UPDATE ielts_essays SET task_type = $1, updated_at = $2 WHERE id = $3", [
      fields.taskType,
      now,
      id,
    ]);
  }
}

export async function markEssayReviewed(id: string, at: string = nowIso()): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE ielts_essays SET reviewed_at = $1 WHERE id = $2", [at, id]);
}

export async function setEssayDeletedAt(id: string, deletedAt: string | null): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE ielts_essays SET deleted_at = $1 WHERE id = $2", [deletedAt, id]);
}

export async function hardDeleteEssay(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM ielts_essays WHERE id = $1", [id]);
}

export async function listEssayIdsDeletedBefore(cutoffIso: string): Promise<string[]> {
  const db = await getDatabase();
  const rows = await db.select<{ id: string }>(
    "SELECT id FROM ielts_essays WHERE deleted_at IS NOT NULL AND deleted_at < $1",
    [cutoffIso],
  );
  return rows.map((r) => r.id);
}
