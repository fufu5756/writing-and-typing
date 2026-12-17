import { getDatabase } from "../../../shared/db/client";
import { nowIso } from "../../../shared/utils/id";
import type { NovelChatRecord } from "../types";

interface ChatRow {
  id: string;
  role: NovelChatRecord["role"];
  content: string;
  status: NovelChatRecord["status"];
  provider: string | null;
  model: string | null;
  novel_id: string | null;
  chapter_id: string | null;
  archived: number;
  created_at: string;
}

const COLUMNS =
  "id, role, content, status, provider, model, novel_id, chapter_id, archived, created_at";

function toRecord(row: ChatRow): NovelChatRecord {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    status: row.status,
    provider: row.provider,
    model: row.model,
    novelId: row.novel_id,
    chapterId: row.chapter_id,
    archived: row.archived === 1,
    createdAt: row.created_at,
  };
}

export async function insertChatMessage(record: NovelChatRecord): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `INSERT INTO novel_chat_messages (${COLUMNS}, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      record.id,
      record.role,
      record.content,
      record.status,
      record.provider,
      record.model,
      record.novelId,
      record.chapterId,
      record.archived ? 1 : 0,
      record.createdAt,
      nowIso(),
    ],
  );
}

export async function updateChatMessage(
  id: string,
  patch: { content?: string; status?: NovelChatRecord["status"] },
): Promise<void> {
  const db = await getDatabase();
  if (patch.content !== undefined && patch.status !== undefined) {
    await db.execute(
      "UPDATE novel_chat_messages SET content = $1, status = $2, updated_at = $3 WHERE id = $4",
      [patch.content, patch.status, nowIso(), id],
    );
  } else if (patch.content !== undefined) {
    await db.execute("UPDATE novel_chat_messages SET content = $1, updated_at = $2 WHERE id = $3", [
      patch.content,
      nowIso(),
      id,
    ]);
  } else if (patch.status !== undefined) {
    await db.execute("UPDATE novel_chat_messages SET status = $1, updated_at = $2 WHERE id = $3", [
      patch.status,
      nowIso(),
      id,
    ]);
  }
}

export async function deleteChatMessages(ids: string[]): Promise<void> {
  const db = await getDatabase();
  for (const id of ids) {
    await db.execute("DELETE FROM novel_chat_messages WHERE id = $1", [id]);
  }
}

/** archived = null 时读取全部 */
export async function listChatMessages(archived: boolean | null): Promise<NovelChatRecord[]> {
  const db = await getDatabase();
  const where = archived === null ? "" : `WHERE archived = ${archived ? 1 : 0}`;
  const rows = await db.select<ChatRow>(
    `SELECT ${COLUMNS} FROM novel_chat_messages ${where} ORDER BY created_at ASC, id ASC`,
  );
  return rows.map(toRecord);
}

export async function countArchivedMessages(): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM novel_chat_messages WHERE archived = 1",
  );
  return rows[0]?.n ?? 0;
}

export async function archiveChatMessages(ids: string[]): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  for (const id of ids) {
    await db.execute("UPDATE novel_chat_messages SET archived = 1, updated_at = $1 WHERE id = $2", [
      now,
      id,
    ]);
  }
}

/** 上次异常退出时仍在生成的回复：标记为已停止，保留已收到的部分 */
export async function markInterruptedMessages(): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "UPDATE novel_chat_messages SET status = 'stopped', updated_at = $1 WHERE status = 'streaming'",
    [nowIso()],
  );
}
