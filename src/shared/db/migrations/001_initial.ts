import type { Migration } from "../migrate";

/**
 * 初始 schema（计划书 §9）。
 * 阶段 1 只建通用设置与 schema_version；业务表在后续阶段迁移中追加。
 */
export const migration001Initial: Migration = {
  version: 1,
  name: "initial_schema",
  async up(db) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER NOT NULL PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    // 回收站框架表：阶段 2+ 使用（计划书 §16.2）
    await db.execute(`
      CREATE TABLE IF NOT EXISTS recycle_bin (
        id TEXT PRIMARY KEY NOT NULL,
        item_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        deleted_at TEXT NOT NULL
      );
    `);
  },
};
