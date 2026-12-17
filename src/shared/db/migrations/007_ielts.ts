import type { Migration } from "../migrate";

/**
 * 阶段 7：雅思作文区（计划书 §7、§9 IeltsEssay / IeltsChatMessage / IeltsChatImage / IeltsMemory /
 * IeltsGlobalProfile / IeltsProfileRevision / IeltsScoreRecord）。
 * 只新建表，不改已有表；每条语句可重复执行。表之间不建外键，删除作文时由程序清理。
 *
 * - 作文删除只写 deleted_at（先进「最近删除」，30 天后清理，§16.1）。
 * - 对话图片的文件放在数据目录的 ielts-images/，表里只记文件名，随备份一起复制。
 * - 水平档案每次修改都存一个新版本（最新一版就是当前档案），可查看历史和回退；
 *   user_lines 是我手动写的行（JSON 数组），后续 AI 更新必须保留。
 * - 分数记录不随作文删除：essay_deleted 标为 1，并保留作文标题快照 essay_label。
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS ielts_essays (
    id TEXT PRIMARY KEY NOT NULL,
    task_type TEXT NOT NULL CHECK (task_type IN ('task1', 'task2')),
    title TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ielts_essays_deleted ON ielts_essays(deleted_at, updated_at)`,
  `CREATE TABLE IF NOT EXISTS ielts_chat_messages (
    id TEXT PRIMARY KEY NOT NULL,
    essay_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'done',
    action TEXT,
    provider TEXT,
    model TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ielts_chat_messages_essay
    ON ielts_chat_messages(essay_id, archived, created_at)`,
  `CREATE TABLE IF NOT EXISTS ielts_chat_images (
    id TEXT PRIMARY KEY NOT NULL,
    essay_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ielts_chat_images_essay ON ielts_chat_images(essay_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ielts_chat_images_message ON ielts_chat_images(message_id)`,
  `CREATE TABLE IF NOT EXISTS ielts_essay_memory (
    id TEXT PRIMARY KEY NOT NULL,
    essay_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_ielts_essay_memory_version
    ON ielts_essay_memory(essay_id, version)`,
  `CREATE TABLE IF NOT EXISTS ielts_profile_versions (
    id TEXT PRIMARY KEY NOT NULL,
    version INTEGER NOT NULL UNIQUE,
    content TEXT NOT NULL DEFAULT '',
    target_band REAL,
    user_lines TEXT NOT NULL DEFAULT '[]',
    edited_by_user INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ielts_score_records (
    id TEXT PRIMARY KEY NOT NULL,
    essay_id TEXT,
    essay_label TEXT NOT NULL DEFAULT '',
    message_id TEXT,
    task_type TEXT NOT NULL CHECK (task_type IN ('task1', 'task2')),
    overall_band REAL NOT NULL,
    task_response REAL,
    coherence_cohesion REAL,
    lexical_resource REAL,
    grammatical_range REAL,
    essay_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ielts_score_records_time ON ielts_score_records(created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_ielts_score_records_message
    ON ielts_score_records(message_id)`,
];

export const migration007Ielts: Migration = {
  version: 7,
  name: "ielts",
  async up(db) {
    for (const statement of STATEMENTS) {
      await db.execute(statement);
    }
  },
};
