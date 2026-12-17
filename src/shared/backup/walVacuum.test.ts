import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

/**
 * 导出用的 `VACUUM INTO` 必须带上还在 `-wal` 里、尚未写回主文件的已提交数据。
 * 这里用 Node 自带的 SQLite 复现同一条语句；桌面端由 tauri-plugin-sql 执行同一条 SQL。
 */

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function quote(path: string): string {
  return `'${path.replace(/'/g, "''")}'`;
}

describe("backup copy includes uncheckpointed WAL", () => {
  it("VACUUM INTO keeps a committed row that is not yet in the main database file", () => {
    const dir = mkdtempSync(join(tmpdir(), "typing-wal-"));
    dirs.push(dir);
    const mainPath = join(dir, "typing_suite.db");
    const copyPath = join(dir, "export.db");
    const mainOnlyPath = join(dir, "main-only.db");

    const db = new DatabaseSync(mainPath);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA wal_autocheckpoint = 0");
    db.exec("CREATE TABLE notes (body TEXT NOT NULL)");
    db.exec("INSERT INTO notes (body) VALUES ('saved-but-not-checkpointed')");

    const wal = readFileSync(`${mainPath}-wal`);
    expect(wal.byteLength).toBeGreaterThan(0);

    // 只拷主文件会漏掉还在 WAL 里的提交
    writeFileSync(mainOnlyPath, readFileSync(mainPath));
    const mainOnly = new DatabaseSync(mainOnlyPath);
    let mainOnlyRows: unknown[] = [];
    try {
      mainOnlyRows = mainOnly.prepare("SELECT body FROM notes").all();
    } catch {
      mainOnlyRows = [];
    }
    mainOnly.close();
    expect(mainOnlyRows).toEqual([]);

    db.exec(`VACUUM INTO ${quote(copyPath)}`);
    const copy = new DatabaseSync(copyPath);
    expect(copy.prepare("SELECT body FROM notes").all()).toEqual([
      { body: "saved-but-not-checkpointed" },
    ]);
    copy.close();
    db.close();
  });
});
