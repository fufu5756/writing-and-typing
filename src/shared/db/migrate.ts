import { migration001Initial } from "./migrations/001_initial";
import { migration002Novel } from "./migrations/002_novel";
import { migration003NovelMemory } from "./migrations/003_novel_memory";
import { migration004EnglishTyping } from "./migrations/004_english_typing";
import { migration005TypingErrorLog } from "./migrations/005_typing_error_log";
import { migration006FreePractice } from "./migrations/006_free_practice";
import { migration007Ielts } from "./migrations/007_ielts";
import { migration008Polish } from "./migrations/008_polish";
import { migration009Rewrite } from "./migrations/009_rewrite";
import { migration010PhraseBook } from "./migrations/010_phrase_book";

export interface SqlDatabase {
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T[]>;
}

export interface Migration {
  version: number;
  name: string;
  up: (db: SqlDatabase) => Promise<void>;
}

/** 按版本号升序排列的迁移列表。新增字段时追加 migration 文件并登记到此处（计划书 §12.4）。 */
export const MIGRATIONS: Migration[] = [
  migration001Initial,
  migration002Novel,
  migration003NovelMemory,
  migration004EnglishTyping,
  migration005TypingErrorLog,
  migration006FreePractice,
  migration007Ielts,
  migration008Polish,
  migration009Rewrite,
  migration010PhraseBook,
];

export const LATEST_SCHEMA_VERSION = Math.max(...MIGRATIONS.map((m) => m.version));

export async function getCurrentSchemaVersion(db: SqlDatabase): Promise<number> {
  try {
    const rows = await db.select<{ version: number }>(
      "SELECT version FROM schema_version ORDER BY version DESC LIMIT 1",
    );
    return rows[0]?.version ?? 0;
  } catch {
    // 表尚不存在
    return 0;
  }
}

/**
 * 按版本顺序执行未应用的迁移。`targetVersion` 仅供测试模拟旧版本数据库。
 */
export async function runMigrations(
  db: SqlDatabase,
  targetVersion: number = LATEST_SCHEMA_VERSION,
): Promise<{ from: number; to: number }> {
  const sorted = [...MIGRATIONS].sort((a, b) => a.version - b.version);
  const from = await getCurrentSchemaVersion(db);
  let current = from;

  for (const migration of sorted) {
    if (migration.version <= current || migration.version > targetVersion) continue;
    await migration.up(db);
    await db.execute(
      "INSERT OR REPLACE INTO schema_version (version, applied_at) VALUES ($1, $2)",
      [migration.version, new Date().toISOString()],
    );
    current = migration.version;
  }

  return { from, to: current };
}

/** 升级前备份失败：数据库保持原样，没有执行任何迁移 */
export class MigrationBackupError extends Error {
  readonly fromVersion: number;
  readonly toVersion: number;

  constructor(fromVersion: number, toVersion: number, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      `升级数据前的自动备份失败，为保护你的数据，本次没有升级数据库，原有数据没有任何改动（仍是第 ${fromVersion} 版结构）。` +
        `原因：${reason}。请检查磁盘空间和数据文件夹的写入权限，然后点「重试」或重新打开软件。`,
    );
    this.name = "MigrationBackupError";
    this.fromVersion = fromVersion;
    this.toVersion = toVersion;
  }
}

/** 全新安装（没有任何表）时没有可备份的内容 */
async function hasAnyTable(db: SqlDatabase): Promise<boolean> {
  const rows = await db.select<{ count: number }>(
    "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  return Number(rows[0]?.count ?? 0) > 0;
}

/**
 * 有待执行的迁移时先备份，再迁移（计划书 §12.4、§16.2）。
 * 每次升级都备份，不看当天是否已有每日备份；备份失败就抛 MigrationBackupError，不碰数据库。
 */
export async function runMigrationsWithBackup(
  db: SqlDatabase,
  backup: (fromVersion: number) => Promise<unknown>,
  targetVersion: number = LATEST_SCHEMA_VERSION,
): Promise<{ from: number; to: number; backedUp: boolean }> {
  const from = await getCurrentSchemaVersion(db);
  let backedUp = false;
  if (from < targetVersion && (from > 0 || (await hasAnyTable(db)))) {
    try {
      await backup(from);
    } catch (error) {
      throw new MigrationBackupError(from, targetVersion, error);
    }
    backedUp = true;
  }
  const result = await runMigrations(db, targetVersion);
  return { ...result, backedUp };
}
