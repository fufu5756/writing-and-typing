import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { BandScores, IeltsScoreRecord, IeltsTaskType } from "../types";

interface ScoreRow {
  id: string;
  essay_id: string | null;
  essay_label: string;
  message_id: string | null;
  task_type: IeltsTaskType;
  overall_band: number;
  task_response: number | null;
  coherence_cohesion: number | null;
  lexical_resource: number | null;
  grammatical_range: number | null;
  essay_deleted: number;
  is_rewrite: number;
  created_at: string;
}

const COLUMNS =
  "id, essay_id, essay_label, message_id, task_type, overall_band, task_response, " +
  "coherence_cohesion, lexical_resource, grammatical_range, essay_deleted, is_rewrite, created_at";

function toRecord(row: ScoreRow): IeltsScoreRecord {
  return {
    id: row.id,
    essayId: row.essay_id,
    essayLabel: row.essay_label,
    messageId: row.message_id,
    taskType: row.task_type,
    overall: row.overall_band,
    taskResponse: row.task_response,
    coherenceCohesion: row.coherence_cohesion,
    lexicalResource: row.lexical_resource,
    grammaticalRange: row.grammatical_range,
    essayDeleted: row.essay_deleted === 1,
    isRewrite: row.is_rewrite === 1,
    createdAt: row.created_at,
  };
}

/** 同一条回复只记一次（message_id 唯一）；返回 null 表示已经记过 */
export async function insertScoreRecord(params: {
  essayId: string;
  essayLabel: string;
  messageId: string;
  taskType: IeltsTaskType;
  scores: BandScores;
  createdAt?: string;
  /** 重写稿的评分；不覆盖这篇作文原来的分数，另记一条 */
  isRewrite?: boolean;
}): Promise<IeltsScoreRecord | null> {
  const db = await getDatabase();
  const existing = await db.select<{ id: string }>(
    "SELECT id FROM ielts_score_records WHERE message_id = $1",
    [params.messageId],
  );
  if (existing.length > 0) return null;
  const record: IeltsScoreRecord = {
    id: createId(),
    essayId: params.essayId,
    essayLabel: params.essayLabel,
    messageId: params.messageId,
    taskType: params.taskType,
    ...params.scores,
    essayDeleted: false,
    isRewrite: params.isRewrite === true,
    createdAt: params.createdAt ?? nowIso(),
  };
  await db.execute(
    `INSERT INTO ielts_score_records (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      record.id,
      record.essayId,
      record.essayLabel,
      record.messageId,
      record.taskType,
      record.overall,
      record.taskResponse,
      record.coherenceCohesion,
      record.lexicalResource,
      record.grammaticalRange,
      0,
      record.isRewrite ? 1 : 0,
      record.createdAt,
    ],
  );
  return record;
}

/** 按时间从早到晚 */
export async function listScoreRecords(): Promise<IeltsScoreRecord[]> {
  const db = await getDatabase();
  const rows = await db.select<ScoreRow>(
    `SELECT ${COLUMNS} FROM ielts_score_records ORDER BY created_at ASC, id ASC`,
  );
  return rows.map(toRecord);
}

/** 最近 n 条，按时间从早到晚 */
export async function listRecentScoreRecords(limit: number): Promise<IeltsScoreRecord[]> {
  const db = await getDatabase();
  const rows = await db.select<ScoreRow>(
    `SELECT ${COLUMNS} FROM ielts_score_records ORDER BY created_at DESC, id DESC LIMIT $1`,
    [limit],
  );
  return rows.map(toRecord).reverse();
}

/** 作文进回收站或恢复时更新「作文已删除」标记；分数记录本身不删 */
export async function setScoresEssayDeleted(essayId: string, deleted: boolean): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE ielts_score_records SET essay_deleted = $1 WHERE essay_id = $2", [
    deleted ? 1 : 0,
    essayId,
  ]);
}

export async function updateScoresEssayLabel(essayId: string, label: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE ielts_score_records SET essay_label = $1 WHERE essay_id = $2", [
    label,
    essayId,
  ]);
}
