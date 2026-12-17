import type { ChatMessageStatus } from "../../../shared/components/AiChatWindow/chatSession";
import { getDatabase } from "../../../shared/db/client";
import { nowIso } from "../../../shared/utils/id";
import type { IeltsChatImageRecord, IeltsChatRecord } from "../types";

interface ChatRow {
  id: string;
  essay_id: string;
  role: IeltsChatRecord["role"];
  content: string;
  status: ChatMessageStatus;
  action: string | null;
  provider: string | null;
  model: string | null;
  archived: number;
  created_at: string;
}

const COLUMNS =
  "id, essay_id, role, content, status, action, provider, model, archived, created_at";

function toRecord(row: ChatRow): IeltsChatRecord {
  return {
    id: row.id,
    essayId: row.essay_id,
    role: row.role,
    content: row.content,
    status: row.status,
    action: row.action,
    provider: row.provider,
    model: row.model,
    archived: row.archived === 1,
    createdAt: row.created_at,
  };
}

export async function insertChatMessage(record: IeltsChatRecord): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `INSERT INTO ielts_chat_messages (${COLUMNS}, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      record.id,
      record.essayId,
      record.role,
      record.content,
      record.status,
      record.action,
      record.provider,
      record.model,
      record.archived ? 1 : 0,
      record.createdAt,
      nowIso(),
    ],
  );
}

export async function updateChatMessage(
  id: string,
  patch: { content?: string; status?: ChatMessageStatus },
): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  if (patch.content !== undefined) {
    await db.execute("UPDATE ielts_chat_messages SET content = $1, updated_at = $2 WHERE id = $3", [
      patch.content,
      now,
      id,
    ]);
  }
  if (patch.status !== undefined) {
    await db.execute("UPDATE ielts_chat_messages SET status = $1, updated_at = $2 WHERE id = $3", [
      patch.status,
      now,
      id,
    ]);
  }
}

export async function deleteChatMessages(ids: string[]): Promise<void> {
  const db = await getDatabase();
  for (const id of ids) {
    await db.execute("DELETE FROM ielts_chat_messages WHERE id = $1", [id]);
  }
}

/** archived = null 时读取全部 */
export async function listChatMessages(
  essayId: string,
  archived: boolean | null,
): Promise<IeltsChatRecord[]> {
  const db = await getDatabase();
  const where = archived === null ? "" : `AND archived = ${archived ? 1 : 0}`;
  const rows = await db.select<ChatRow>(
    `SELECT ${COLUMNS} FROM ielts_chat_messages WHERE essay_id = $1 ${where}
     ORDER BY created_at ASC, id ASC`,
    [essayId],
  );
  return rows.map(toRecord);
}

export async function countArchivedMessages(essayId: string): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM ielts_chat_messages WHERE essay_id = $1 AND archived = 1",
    [essayId],
  );
  return rows[0]?.n ?? 0;
}

export async function archiveChatMessages(ids: string[]): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  for (const id of ids) {
    await db.execute("UPDATE ielts_chat_messages SET archived = 1, updated_at = $1 WHERE id = $2", [
      now,
      id,
    ]);
  }
}

/** 上次异常退出时这篇作文仍在生成的回复：标为已停止，保留已收到的部分 */
export async function markInterruptedMessages(essayId: string): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `UPDATE ielts_chat_messages SET status = 'stopped', updated_at = $1
     WHERE essay_id = $2 AND status = 'streaming'`,
    [nowIso(), essayId],
  );
}

export async function deleteChatMessagesOfEssay(essayId: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM ielts_chat_messages WHERE essay_id = $1", [essayId]);
}

/* ───────────── 图片 ───────────── */

interface ImageRow {
  id: string;
  essay_id: string;
  message_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  position: number;
  created_at: string;
}

const IMAGE_COLUMNS =
  "id, essay_id, message_id, file_name, mime_type, size_bytes, position, created_at";

function toImage(row: ImageRow): IeltsChatImageRecord {
  return {
    id: row.id,
    essayId: row.essay_id,
    messageId: row.message_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    position: row.position,
    createdAt: row.created_at,
  };
}

export async function insertChatImage(record: IeltsChatImageRecord): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    `INSERT INTO ielts_chat_images (${IMAGE_COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      record.id,
      record.essayId,
      record.messageId,
      record.fileName,
      record.mimeType,
      record.sizeBytes,
      record.position,
      record.createdAt,
    ],
  );
}

/** 这篇作文发过的全部图片（含已归档对话里的），按发送顺序 */
export async function listChatImagesOfEssay(essayId: string): Promise<IeltsChatImageRecord[]> {
  const db = await getDatabase();
  const rows = await db.select<ImageRow>(
    `SELECT ${IMAGE_COLUMNS} FROM ielts_chat_images WHERE essay_id = $1
     ORDER BY created_at ASC, position ASC`,
    [essayId],
  );
  return rows.map(toImage);
}

export async function listChatImagesOfMessages(
  messageIds: string[],
): Promise<IeltsChatImageRecord[]> {
  const db = await getDatabase();
  const result: IeltsChatImageRecord[] = [];
  for (const id of messageIds) {
    const rows = await db.select<ImageRow>(
      `SELECT ${IMAGE_COLUMNS} FROM ielts_chat_images WHERE message_id = $1 ORDER BY position ASC`,
      [id],
    );
    result.push(...rows.map(toImage));
  }
  return result;
}

export async function deleteChatImageRows(ids: string[]): Promise<void> {
  const db = await getDatabase();
  for (const id of ids) {
    await db.execute("DELETE FROM ielts_chat_images WHERE id = $1", [id]);
  }
}
