import type { Migration } from "../migrate";

/**
 * 阶段 5：英文打字速度测试（计划书 §6.1、§9 TypingPreset / TypingTestResult）。
 * 只新建表，不改已有表；每条语句可重复执行。
 * 模板删除时只写 deleted_at（先进「最近删除」，30 天后清理，§16.1）。
 * 测试记录的 preset_id 不加外键：模板删了，记录仍保留它当时的完整内容（content_snapshot）。
 * wpm / net_wpm 可为空：用时为 0（只有 1 个字符的测试）时无法计算速度。
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS typing_presets (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_typing_presets_deleted
    ON typing_presets(deleted_at, updated_at)`,
  `CREATE TABLE IF NOT EXISTS typing_test_results (
    id TEXT PRIMARY KEY NOT NULL,
    preset_id TEXT,
    content_snapshot TEXT NOT NULL,
    char_count INTEGER NOT NULL,
    error_count INTEGER NOT NULL,
    wpm REAL,
    net_wpm REAL,
    accuracy REAL NOT NULL,
    backspace_count INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_typing_test_results_created
    ON typing_test_results(created_at)`,
];

export const migration004EnglishTyping: Migration = {
  version: 4,
  name: "english_typing",
  async up(db) {
    for (const statement of STATEMENTS) {
      await db.execute(statement);
    }
  },
};
