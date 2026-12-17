import type { Migration } from "../migrate";

/**
 * 小说创作区数据表（计划书 §9、§16.2）。只新增表和列，不改动已有数据。
 * 卷表先建好但界面暂用扁平章节列表（§5.3 允许）。
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS novels (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    cover_file TEXT,
    synopsis TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS novel_characters (
    id TEXT PRIMARY KEY NOT NULL,
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    appearance TEXT NOT NULL DEFAULT '',
    personality TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT '',
    relationships TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS novel_settings (
    id TEXT PRIMARY KEY NOT NULL,
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS novel_volumes (
    id TEXT PRIMARY KEY NOT NULL,
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS novel_chapters (
    id TEXT PRIMARY KEY NOT NULL,
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    volume_id TEXT REFERENCES novel_volumes(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    summary TEXT,
    summary_stale INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL,
    word_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_novel_chapters_order
    ON novel_chapters(novel_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS chapter_revisions (
    id TEXT PRIMARY KEY NOT NULL,
    chapter_id TEXT NOT NULL REFERENCES novel_chapters(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    word_count INTEGER NOT NULL,
    reason TEXT NOT NULL
      CHECK (reason IN ('auto', 'before_replace', 'before_delete', 'before_restore', 'manual')),
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_chapter_revisions_chapter
    ON chapter_revisions(chapter_id, created_at)`,
];

export const migration002Novel: Migration = {
  version: 2,
  name: "novel_module",
  async up(db) {
    // 逐条执行：tauri-plugin-sql 与 sql.js 对单次多语句的支持不一致
    for (const statement of STATEMENTS) {
      await db.execute(statement);
    }
    // ALTER 不能用 IF NOT EXISTS；中途崩溃后重跑迁移时要能跳过已加的列
    const columns = await db.select<{ name: string }>("PRAGMA table_info(recycle_bin)");
    if (!columns.some((column) => column.name === "module")) {
      await db.execute("ALTER TABLE recycle_bin ADD COLUMN module TEXT NOT NULL DEFAULT 'unknown'");
    }
    await db.execute(
      "CREATE INDEX IF NOT EXISTS idx_recycle_bin_module ON recycle_bin(module, deleted_at)",
    );
  },
};
