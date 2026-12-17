import type { Migration } from "../migrate";

/**
 * 阶段 10：雅思个人短语本。
 * `ielts_phrase_book` 只属于雅思区。小说区 AI 不读取这张表。
 * `CREATE TABLE IF NOT EXISTS`，中途失败后可以安全重跑。
 */
export const migration010PhraseBook: Migration = {
  version: 10,
  name: "phase10_phrase_book",
  async up(db) {
    await db.execute(`CREATE TABLE IF NOT EXISTS ielts_phrase_book (
      id TEXT PRIMARY KEY NOT NULL,
      category TEXT NOT NULL,
      content TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  },
};
