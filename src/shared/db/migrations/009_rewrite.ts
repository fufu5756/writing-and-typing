import type { Migration } from "../migrate";

/**
 * 阶段 9：雅思批改后的重写稿（计划书 §17）。
 * - `ielts_essay_rewrites`：每篇作文一份当前重写稿，`essay_id` 唯一。另有 `id`，合并导入换 id 时要用。原稿仍在 `ielts_essays`，重写稿从不写回原稿。
 * - `ielts_score_records.is_rewrite`：重写稿再次评分时记为 1。主趋势默认不画这些分数，分数表里标「重写版」。
 * 旧记录的 `is_rewrite` 为 0。每条语句都能在中途崩溃后安全重跑。
 */
export const migration009Rewrite: Migration = {
  version: 9,
  name: "phase9_rewrite",
  async up(db) {
    const columns = await db.select<{ name: string }>("PRAGMA table_info(ielts_score_records)");
    if (columns.length > 0 && !columns.some((column) => column.name === "is_rewrite")) {
      await db.execute(
        "ALTER TABLE ielts_score_records ADD COLUMN is_rewrite INTEGER NOT NULL DEFAULT 0",
      );
    }
    await db.execute(`CREATE TABLE IF NOT EXISTS ielts_essay_rewrites (
      id TEXT PRIMARY KEY NOT NULL,
      essay_id TEXT NOT NULL UNIQUE,
      content TEXT NOT NULL DEFAULT '',
      word_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  },
};
