import initSqlJs, { type SqlJsConfig, type SqlValue } from "sql.js";
import type { SqlDatabase } from "./migrate";

/**
 * 真实 SQLite（WASM）实现：用于 Vitest 与浏览器预览，保证与桌面端同一套 SQL 可执行。
 * 查询统一使用 tauri-plugin-sql 的 `$1` 占位符；这里改写成 SQLite 的 `?1`，按序号绑定，
 * 与参数在语句中出现的先后无关。
 */
function toIndexedPlaceholders(query: string): string {
  return query.replace(/\$(\d+)/g, "?$1");
}

function toSqlValue(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "string") return value;
  if (value instanceof Uint8Array) return value;
  throw new Error(`不支持的 SQL 参数类型：${typeof value}`);
}

export async function createSqlJsDatabase(config?: SqlJsConfig): Promise<SqlDatabase> {
  const SQL = await initSqlJs(config);
  const db = new SQL.Database();
  db.exec("PRAGMA foreign_keys = ON");

  return {
    async execute(query, bindValues = []) {
      const values = bindValues.map(toSqlValue);
      db.run(toIndexedPlaceholders(query), values.length > 0 ? values : undefined);
      return { rowsAffected: db.getRowsModified() };
    },
    async select<T>(query: string, bindValues: unknown[] = []) {
      const statement = db.prepare(toIndexedPlaceholders(query));
      try {
        statement.bind(bindValues.map(toSqlValue));
        const rows: T[] = [];
        while (statement.step()) {
          rows.push(statement.getAsObject() as T);
        }
        return rows;
      } finally {
        statement.free();
      }
    },
  };
}
