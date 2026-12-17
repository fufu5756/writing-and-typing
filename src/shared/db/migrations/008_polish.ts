import type { Migration } from "../migrate";

/**
 * 阶段 8：
 * - 作者交代事项可指定「计划回收的章节」（计划书 §5.5.3 第 9 条）。按章节 id 绑定，不按章节序号；
 *   可为空，旧数据不受影响。章节删除后提醒自动取消，清单里标明「计划回收的章节已删除」。
 * - 雅思作文每次请 AI 批改时保存当时的正文（§7.3「修改前后对比」）。不建外键，删除作文时由程序清理。
 * 每条语句都能在中途崩溃后安全重跑。
 */
export const migration008Polish: Migration = {
  version: 8,
  name: "phase8_polish",
  async up(db) {
    const columns = await db.select<{ name: string }>("PRAGMA table_info(novel_author_notes)");
    if (!columns.some((column) => column.name === "target_chapter_id")) {
      await db.execute("ALTER TABLE novel_author_notes ADD COLUMN target_chapter_id TEXT");
    }
    await db.execute(`CREATE TABLE IF NOT EXISTS ielts_essay_versions (
      id TEXT PRIMARY KEY NOT NULL,
      essay_id TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      word_count INTEGER NOT NULL DEFAULT 0,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    await db.execute(
      "CREATE INDEX IF NOT EXISTS idx_ielts_essay_versions_essay ON ielts_essay_versions(essay_id, created_at)",
    );
  },
};
