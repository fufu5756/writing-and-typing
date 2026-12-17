import { setDatabaseForTests } from "./client";
import { runMigrations, type SqlDatabase } from "./migrate";
import { createSqlJsDatabase } from "./sqlJsDatabase";

/** 测试辅助：建一个已迁移到最新版本的内存 SQLite，并设为全局数据库 */
export async function useFreshTestDatabase(): Promise<SqlDatabase> {
  const db = await createSqlJsDatabase();
  await runMigrations(db);
  setDatabaseForTests(db);
  return db;
}
