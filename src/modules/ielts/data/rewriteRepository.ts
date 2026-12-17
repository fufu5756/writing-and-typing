import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { IeltsEssayRewrite } from "../types";
import { countEnglishWords } from "../logic/wordCount";

interface RewriteRow {
  essay_id: string;
  content: string;
  word_count: number;
  created_at: string;
  updated_at: string;
}

function toRewrite(row: RewriteRow): IeltsEssayRewrite {
  return {
    essayId: row.essay_id,
    content: row.content,
    wordCount: row.word_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getRewrite(essayId: string): Promise<IeltsEssayRewrite | null> {
  const db = await getDatabase();
  const rows = await db.select<RewriteRow>(
    "SELECT essay_id, content, word_count, created_at, updated_at FROM ielts_essay_rewrites WHERE essay_id = $1",
    [essayId],
  );
  return rows[0] ? toRewrite(rows[0]) : null;
}

/** 没有重写稿时新建一份空白稿；已有则原样返回，不覆盖已写的内容 */
export async function ensureRewrite(essayId: string): Promise<IeltsEssayRewrite> {
  const existing = await getRewrite(essayId);
  if (existing) return existing;
  const db = await getDatabase();
  const now = nowIso();
  await db.execute(
    `INSERT INTO ielts_essay_rewrites (id, essay_id, content, word_count, created_at, updated_at)
     VALUES ($1, $2, '', 0, $3, $3)`,
    [createId(), essayId, now],
  );
  return { essayId, content: "", wordCount: 0, createdAt: now, updatedAt: now };
}

/** 只写重写稿。原稿在 ielts_essays 里，这个函数不碰它。 */
export async function saveRewriteContent(essayId: string, content: string): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.execute(
    `INSERT INTO ielts_essay_rewrites (id, essay_id, content, word_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)
     ON CONFLICT(essay_id) DO UPDATE SET content = $3, word_count = $4, updated_at = $5`,
    [createId(), essayId, content, countEnglishWords(content), now],
  );
}

/** 重新开始：清空重写稿，原稿不动 */
export async function clearRewrite(essayId: string): Promise<void> {
  await saveRewriteContent(essayId, "");
}

export async function deleteRewrite(essayId: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM ielts_essay_rewrites WHERE essay_id = $1", [essayId]);
}
