import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { IeltsEssayVersion } from "../types";

interface VersionRow {
  id: string;
  essay_id: string;
  topic: string;
  content: string;
  word_count: number;
  action: string;
  created_at: string;
}

const COLUMNS = "id, essay_id, topic, content, word_count, action, created_at";

function toVersion(row: VersionRow): IeltsEssayVersion {
  return {
    id: row.id,
    essayId: row.essay_id,
    topic: row.topic,
    content: row.content,
    wordCount: Number(row.word_count),
    action: row.action,
    createdAt: row.created_at,
  };
}

/** 最新的在前 */
export async function listVersionsOfEssay(essayId: string): Promise<IeltsEssayVersion[]> {
  const db = await getDatabase();
  const rows = await db.select<VersionRow>(
    `SELECT ${COLUMNS} FROM ielts_essay_versions WHERE essay_id = $1 ORDER BY created_at DESC, id DESC`,
    [essayId],
  );
  return rows.map(toVersion);
}

export async function insertVersion(
  fields: Pick<IeltsEssayVersion, "essayId" | "topic" | "content" | "wordCount" | "action">,
): Promise<IeltsEssayVersion> {
  const db = await getDatabase();
  const version: IeltsEssayVersion = { id: createId(), ...fields, createdAt: nowIso() };
  await db.execute(
    `INSERT INTO ielts_essay_versions (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      version.id,
      version.essayId,
      version.topic,
      version.content,
      version.wordCount,
      version.action,
      version.createdAt,
    ],
  );
  return version;
}

export async function deleteVersionsOfEssay(essayId: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM ielts_essay_versions WHERE essay_id = $1", [essayId]);
}
