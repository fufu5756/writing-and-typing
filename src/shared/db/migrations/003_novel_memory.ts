import type { Migration, SqlDatabase } from "../migrate";

/**
 * 小说区 AI 记忆（计划书 §5.5.3、§9）：对话原文（含已归档）、核心记忆版本、作者交代事项清单。
 * 另外重建章节快照表，让「插入 AI 内容前」成为合法的快照原因（SQLite 不能修改 CHECK 约束）。
 * 迁移没有事务，每一步都要能在中途崩溃后安全重跑。
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS novel_chat_messages (
    id TEXT PRIMARY KEY NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'done'
      CHECK (status IN ('streaming', 'done', 'stopped', 'error')),
    provider TEXT,
    model TEXT,
    novel_id TEXT,
    chapter_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_novel_chat_messages_order
    ON novel_chat_messages(archived, created_at)`,
  `CREATE TABLE IF NOT EXISTS novel_core_memory (
    id TEXT PRIMARY KEY NOT NULL,
    version INTEGER NOT NULL UNIQUE,
    content TEXT NOT NULL,
    edited_by_user INTEGER NOT NULL DEFAULT 0,
    user_lines TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL CHECK (reason IN ('compact', 'manual', 'restore')),
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS novel_author_notes (
    id TEXT PRIMARY KEY NOT NULL,
    novel_id TEXT,
    chapter_id TEXT,
    content TEXT NOT NULL,
    original_quote TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    source TEXT NOT NULL CHECK (source IN ('auto', 'manual')),
    message_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_novel_author_notes_created
    ON novel_author_notes(deleted_at, created_at)`,
];

const REVISIONS_V3 = `CREATE TABLE IF NOT EXISTS chapter_revisions_v3 (
    id TEXT PRIMARY KEY NOT NULL,
    chapter_id TEXT NOT NULL REFERENCES novel_chapters(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    word_count INTEGER NOT NULL,
    reason TEXT NOT NULL
      CHECK (reason IN ('auto', 'before_replace', 'before_delete', 'before_restore', 'manual', 'before_ai_insert')),
    created_at TEXT NOT NULL
  )`;

async function tableExists(db: SqlDatabase, name: string): Promise<boolean> {
  const rows = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = $1",
    [name],
  );
  return rows.length > 0;
}

async function rebuildRevisionsTable(db: SqlDatabase): Promise<void> {
  const hasOld = await tableExists(db, "chapter_revisions");
  const hasNew = await tableExists(db, "chapter_revisions_v3");
  if (hasOld && !hasNew) {
    const sql = await db.select<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chapter_revisions'",
    );
    if (sql[0]?.sql.includes("before_ai_insert")) return;
  }
  // tauri-plugin-sql 是连接池，分开 execute 的 DDL 可能落在不同连接上，看到过期的表结构；
  // 所以整个重建放进一次 execute、一个事务
  const steps = ["BEGIN", REVISIONS_V3];
  if (hasOld) {
    steps.push(
      `INSERT OR IGNORE INTO chapter_revisions_v3 (id, chapter_id, content, word_count, reason, created_at)
       SELECT id, chapter_id, content, word_count, reason, created_at FROM chapter_revisions`,
      "DROP TABLE chapter_revisions",
    );
  }
  steps.push(
    "ALTER TABLE chapter_revisions_v3 RENAME TO chapter_revisions",
    "CREATE INDEX IF NOT EXISTS idx_chapter_revisions_chapter ON chapter_revisions(chapter_id, created_at)",
    "COMMIT",
  );
  await db.execute(steps.join(";\n"));
}

export const migration003NovelMemory: Migration = {
  version: 3,
  name: "novel_ai_memory",
  async up(db) {
    for (const statement of STATEMENTS) {
      await db.execute(statement);
    }
    await rebuildRevisionsTable(db);
  },
};
