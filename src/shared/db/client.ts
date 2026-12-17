import type { SqlDatabase } from "./migrate";
import { runMigrations, runMigrationsWithBackup } from "./migrate";
import { isTauriRuntime } from "../utils/isTauri";

/** tauri-plugin-sql 把相对路径解析到应用配置目录（app_config_dir） */
export const DATABASE_FILE_NAME = "typing_suite.db";

let dbPromise: Promise<SqlDatabase> | null = null;
let closeTauriDatabase: (() => Promise<void>) | null = null;

/** 打开一个 SQLite 文件（相对路径在数据目录下，绝对路径原样使用）；返回连接和只关闭它自己的函数 */
export async function openTauriDatabaseFile(
  path: string,
): Promise<{ db: SqlDatabase; close: () => Promise<void> }> {
  const Database = (await import("@tauri-apps/plugin-sql")).default;
  const raw = await Database.load(`sqlite:${path}`);
  return {
    db: {
      execute: (query, bindValues) => raw.execute(query, bindValues),
      select: (query, bindValues) => raw.select(query, bindValues),
    },
    // 必须指明连接名：不带参数的 close() 会关闭所有连接池
    close: async () => {
      await raw.close(raw.path);
    },
  };
}

async function createTauriDatabase(): Promise<SqlDatabase> {
  const { db, close } = await openTauriDatabaseFile(DATABASE_FILE_NAME);
  closeTauriDatabase = close;
  return db;
}

/** 导入备份替换数据库文件前关闭主数据库；之后必须重新载入页面 */
export async function closeDatabaseForReplacement(): Promise<void> {
  const close = closeTauriDatabase;
  dbPromise = null;
  closeTauriDatabase = null;
  await close?.();
}

/** 浏览器预览：内存中的真实 SQLite，刷新页面即清空，不写磁盘 */
async function createPreviewDatabase(): Promise<SqlDatabase> {
  const [{ createSqlJsDatabase }, { default: wasmUrl }] = await Promise.all([
    import("./sqlJsDatabase"),
    import("sql.js/dist/sql-wasm.wasm?url"),
  ]);
  return createSqlJsDatabase({ locateFile: () => wasmUrl });
}

async function openAndMigrate(): Promise<SqlDatabase> {
  if (!isTauriRuntime()) {
    // 浏览器预览每次都是空的内存库，没有可备份的数据
    const db = await createPreviewDatabase();
    await runMigrations(db);
    return db;
  }
  const db = await createTauriDatabase();
  // 动态导入：备份服务本身依赖 getDatabase
  const { backupBeforeMigration } = await import("../backup/backupService");
  await runMigrationsWithBackup(db, (fromVersion) => backupBeforeMigration(db, fromVersion));
  return db;
}

/**
 * 获取数据库单例并执行迁移（迁移前先备份）。失败后清掉单例，重试时重新打开。
 */
export async function getDatabase(): Promise<SqlDatabase> {
  if (!dbPromise) {
    const pending = openAndMigrate();
    dbPromise = pending;
    pending.catch(() => {
      if (dbPromise === pending) dbPromise = null;
    });
  }
  return dbPromise;
}

export function isPersistentDatabase(): boolean {
  return isTauriRuntime();
}

/** 测试用：注入数据库（传 null 重置单例） */
export function setDatabaseForTests(db: SqlDatabase | null): void {
  dbPromise = db ? Promise.resolve(db) : null;
}
