import type { Migration } from "../migrate";

/**
 * 阶段 6：英文自由练习 · 横线本（计划书 §6.2、§9 FreePracticePage）。
 * 只新建表，不改已有表；每条语句可重复执行。
 * notebook_id 预留给以后的多本横线本，目前只有一本（'default'）。
 * 页面删除时只写 deleted_at（先进「最近删除」，30 天后清理，§16.1）。
 * page_number 只用于排序，删除页面后不重新编号，恢复时回到原来的位置。
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS free_practice_pages (
    id TEXT PRIMARY KEY NOT NULL,
    notebook_id TEXT NOT NULL DEFAULT 'default',
    page_number INTEGER NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_free_practice_pages_order
    ON free_practice_pages(notebook_id, deleted_at, page_number)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_free_practice_pages_number
    ON free_practice_pages(notebook_id, page_number)`,
];

export const migration006FreePractice: Migration = {
  version: 6,
  name: "free_practice",
  async up(db) {
    for (const statement of STATEMENTS) {
      await db.execute(statement);
    }
  },
};
