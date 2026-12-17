import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { IeltsEssayMemory } from "../types";

interface MemoryRow {
  id: string;
  essay_id: string;
  version: number;
  content: string;
  created_at: string;
}

function toMemory(row: MemoryRow): IeltsEssayMemory {
  return {
    id: row.id,
    essayId: row.essay_id,
    version: row.version,
    content: row.content,
    createdAt: row.created_at,
  };
}

/** 单篇记忆（§7.3）：这篇作文较早对话压缩后的要点，最新一版生效 */
export async function getLatestEssayMemory(essayId: string): Promise<IeltsEssayMemory | null> {
  const db = await getDatabase();
  const rows = await db.select<MemoryRow>(
    `SELECT id, essay_id, version, content, created_at FROM ielts_essay_memory
     WHERE essay_id = $1 ORDER BY version DESC LIMIT 1`,
    [essayId],
  );
  return rows[0] ? toMemory(rows[0]) : null;
}

export async function insertEssayMemory(
  essayId: string,
  content: string,
): Promise<IeltsEssayMemory> {
  const db = await getDatabase();
  const latest = await getLatestEssayMemory(essayId);
  const memory: IeltsEssayMemory = {
    id: createId(),
    essayId,
    version: (latest?.version ?? 0) + 1,
    content,
    createdAt: nowIso(),
  };
  await db.execute(
    `INSERT INTO ielts_essay_memory (id, essay_id, version, content, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [memory.id, memory.essayId, memory.version, memory.content, memory.createdAt],
  );
  return memory;
}

export async function deleteEssayMemory(essayId: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM ielts_essay_memory WHERE essay_id = $1", [essayId]);
}
