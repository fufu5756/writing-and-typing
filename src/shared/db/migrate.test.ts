import { afterEach, describe, expect, it, vi } from "vitest";
import { setDatabaseForTests } from "./client";
import {
  getCurrentSchemaVersion,
  LATEST_SCHEMA_VERSION,
  MigrationBackupError,
  runMigrations,
  runMigrationsWithBackup,
} from "./migrate";
import { migration002Novel } from "./migrations/002_novel";
import { migration003NovelMemory } from "./migrations/003_novel_memory";
import { migration004EnglishTyping } from "./migrations/004_english_typing";
import { migration005TypingErrorLog } from "./migrations/005_typing_error_log";
import { migration006FreePractice } from "./migrations/006_free_practice";
import { migration007Ielts } from "./migrations/007_ielts";
import { migration008Polish } from "./migrations/008_polish";
import { migration009Rewrite } from "./migrations/009_rewrite";
import { migration010PhraseBook } from "./migrations/010_phrase_book";
import { createSqlJsDatabase } from "./sqlJsDatabase";

describe("database migrations", () => {
  afterEach(() => setDatabaseForTests(null));

  it("migrates an empty database to the latest version", async () => {
    const db = await createSqlJsDatabase();
    const result = await runMigrations(db);
    expect(result).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION });
    expect(await getCurrentSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  });

  it("is idempotent when already at the latest version", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    const second = await runMigrations(db);
    expect(second).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION });
  });

  it("keeps phase-1 settings, API keys and recycle entries when upgrading from v1", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 1);
    const savedSettings = JSON.stringify({ providers: { deepseek: { apiKey: "sk-keep-me" } } });
    await db.execute("INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)", [
      "app_settings_v1",
      savedSettings,
      "2026-12-10T00:00:00.000Z",
    ]);
    await db.execute(
      "INSERT INTO recycle_bin (id, item_type, item_id, payload, deleted_at) VALUES ($1, $2, $3, $4, $5)",
      ["r1", "novel", "n1", "{}", "2026-12-10T00:00:00.000Z"],
    );

    const result = await runMigrations(db);

    expect(result).toEqual({ from: 1, to: LATEST_SCHEMA_VERSION });
    const settings = await db.select<{ value: string }>(
      "SELECT value FROM app_settings WHERE key = $1",
      ["app_settings_v1"],
    );
    expect(settings[0]?.value).toBe(savedSettings);
    const recycle = await db.select<{ id: string; module: string }>(
      "SELECT id, module FROM recycle_bin",
    );
    expect(recycle).toEqual([{ id: "r1", module: "unknown" }]);
  });

  it("re-running migration 002 after a partial run does not fail", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration002Novel.up(db)).resolves.toBeUndefined();
  });

  it("enforces the chapter revision reason whitelist", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    const now = "2026-12-11T00:00:00.000Z";
    await db.execute(
      "INSERT INTO novels (id, title, created_at, updated_at) VALUES ($1, $2, $3, $3)",
      ["n1", "书", now],
    );
    await db.execute(
      "INSERT INTO novel_chapters (id, novel_id, title, sort_order, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $4)",
      ["c1", "n1", "第一章", now],
    );
    await expect(
      db.execute(
        "INSERT INTO chapter_revisions (id, chapter_id, content, word_count, reason, created_at) VALUES ($1, $2, '', 0, 'bogus', $3)",
        ["r1", "c1", now],
      ),
    ).rejects.toThrow();
  });

  it("upgrades v2 to v3 keeping chapter revisions and allowing the AI-insert reason", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 2);
    const now = "2026-12-11T00:00:00.000Z";
    await db.execute(
      "INSERT INTO novels (id, title, created_at, updated_at) VALUES ($1, $2, $3, $3)",
      ["n1", "书", now],
    );
    await db.execute(
      "INSERT INTO novel_chapters (id, novel_id, title, content, sort_order, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, $5, $5)",
      ["c1", "n1", "第一章", "正文还在", now],
    );
    await db.execute(
      "INSERT INTO chapter_revisions (id, chapter_id, content, word_count, reason, created_at) VALUES ($1, $2, $3, 4, 'manual', $4)",
      ["r1", "c1", "旧版本", now],
    );

    expect(await runMigrations(db)).toEqual({ from: 2, to: LATEST_SCHEMA_VERSION });
    const revisions = await db.select<{ id: string; content: string; reason: string }>(
      "SELECT id, content, reason FROM chapter_revisions",
    );
    expect(revisions).toEqual([{ id: "r1", content: "旧版本", reason: "manual" }]);
    await db.execute(
      "INSERT INTO chapter_revisions (id, chapter_id, content, word_count, reason, created_at) VALUES ($1, $2, '', 0, 'before_ai_insert', $3)",
      ["r2", "c1", now],
    );
    const chapter = await db.select<{ content: string }>("SELECT content FROM novel_chapters");
    expect(chapter[0]?.content).toBe("正文还在");
    const tables = await db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'novel_%' ORDER BY name",
    );
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(["novel_author_notes", "novel_chat_messages", "novel_core_memory"]),
    );
  });

  it("re-running migration 003 (also after a crash between drop and rename) does not fail", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration003NovelMemory.up(db)).resolves.toBeUndefined();

    await db.execute("ALTER TABLE chapter_revisions RENAME TO chapter_revisions_v3");
    await expect(migration003NovelMemory.up(db)).resolves.toBeUndefined();
    const tables = await db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'chapter_revisions%'",
    );
    expect(tables.map((t) => t.name)).toEqual(["chapter_revisions"]);
  });

  it("rebuilds the revisions table in one execute call (pooled connections must not split the DDL)", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 2);
    const executed: string[] = [];
    const recording = {
      select: db.select.bind(db),
      execute: (query: string, values?: unknown[]) => {
        executed.push(query);
        return db.execute(query, values);
      },
    };
    await migration003NovelMemory.up(recording);
    const touching = executed.filter((q) => q.includes("chapter_revisions"));
    expect(touching).toHaveLength(1);
    expect(touching[0]).toMatch(
      /^BEGIN;[\s\S]*DROP TABLE chapter_revisions;[\s\S]*RENAME TO chapter_revisions;[\s\S]*COMMIT$/,
    );
  });
});

describe("migration 004 (english typing)", () => {
  it("upgrades v3 to v4 keeping novels, chat and settings, and adds empty typing tables", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 3);
    await db.execute(
      "INSERT INTO novels (id, title, created_at, updated_at) VALUES ($1, $2, $3, $3)",
      ["n1", "雨城", "2026-12-10T00:00:00.000Z"],
    );
    await db.execute("INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)", [
      "app_settings_v1",
      '{"providers":{}}',
      "2026-12-10T00:00:00.000Z",
    ]);

    const result = await runMigrations(db, 4);

    expect(result).toEqual({ from: 3, to: 4 });
    expect(await db.select("SELECT title FROM novels")).toEqual([{ title: "雨城" }]);
    expect(await db.select("SELECT key FROM app_settings")).toEqual([{ key: "app_settings_v1" }]);
    expect(await db.select("SELECT * FROM typing_presets")).toEqual([]);
    expect(await db.select("SELECT * FROM typing_test_results")).toEqual([]);
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration004EnglishTyping.up(db)).resolves.toBeUndefined();
  });
});

describe("migration 005 (typing error log)", () => {
  it("adds error_log to existing results, leaving old rows NULL", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 4);
    await db.execute(
      `INSERT INTO typing_test_results (id, preset_id, content_snapshot, char_count, error_count,
        wpm, net_wpm, accuracy, backspace_count, duration_ms, created_at)
       VALUES ('r1', NULL, 'abc', 3, 0, 30, 30, 100, 1, 1200, '2026-12-11T00:00:00.000Z')`,
    );

    expect(await runMigrations(db, 5)).toEqual({ from: 4, to: 5 });
    expect(
      await db.select(
        "SELECT id, content_snapshot, backspace_count, error_log FROM typing_test_results",
      ),
    ).toEqual([{ id: "r1", content_snapshot: "abc", backspace_count: 1, error_log: null }]);
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration005TypingErrorLog.up(db)).resolves.toBeUndefined();
  });
});

describe("migration 006 (free practice notebook)", () => {
  it("upgrades v5 to v6 keeping typing results and adds an empty pages table", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 5);
    await db.execute(
      `INSERT INTO typing_test_results (id, preset_id, content_snapshot, char_count, error_count,
        wpm, net_wpm, accuracy, backspace_count, duration_ms, error_log, created_at)
       VALUES ('r1', NULL, 'abc', 3, 1, 30, 20, 66.7, 1, 1200, '[]', '2026-12-11T00:00:00.000Z')`,
    );

    expect(await runMigrations(db, 6)).toEqual({ from: 5, to: 6 });
    expect(await db.select("SELECT id, error_log FROM typing_test_results")).toEqual([
      { id: "r1", error_log: "[]" },
    ]);
    expect(await db.select("SELECT * FROM free_practice_pages")).toEqual([]);
  });

  it("refuses two pages with the same number in one notebook", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 6);
    const insert = (id: string) =>
      db.execute(
        `INSERT INTO free_practice_pages (id, notebook_id, page_number, content, created_at, updated_at)
         VALUES ($1, 'default', 1, '', 't', 't')`,
        [id],
      );
    await insert("p1");
    await expect(insert("p2")).rejects.toThrow();
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration006FreePractice.up(db)).resolves.toBeUndefined();
  });
});

describe("migration 007 (IELTS essays)", () => {
  it("upgrades v6 to v7 keeping free-practice pages and adds empty IELTS tables", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 6);
    await db.execute(
      `INSERT INTO free_practice_pages (id, notebook_id, page_number, content, created_at, updated_at)
       VALUES ('p1', 'default', 1, 'hello', 't', 't')`,
    );
    await db.execute(
      "INSERT INTO app_settings (key, value, updated_at) VALUES ('typing_suite_settings_v1', '{}', 't')",
    );

    expect(await runMigrations(db, 7)).toEqual({ from: 6, to: 7 });
    expect(await db.select("SELECT id, content FROM free_practice_pages")).toEqual([
      { id: "p1", content: "hello" },
    ]);
    expect(await db.select("SELECT key FROM app_settings")).toEqual([
      { key: "typing_suite_settings_v1" },
    ]);
    for (const table of [
      "ielts_essays",
      "ielts_chat_messages",
      "ielts_chat_images",
      "ielts_essay_memory",
      "ielts_profile_versions",
      "ielts_score_records",
    ]) {
      expect(await db.select(`SELECT * FROM ${table}`)).toEqual([]);
    }
  });

  it("only accepts Task 1 / Task 2 essays", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 7);
    await expect(
      db.execute(
        `INSERT INTO ielts_essays (id, task_type, created_at, updated_at) VALUES ('e1', 'task3', 't', 't')`,
      ),
    ).rejects.toThrow();
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration007Ielts.up(db)).resolves.toBeUndefined();
  });
});

describe("migration 008 (phase 8 polish)", () => {
  it("upgrades v7 to v8 keeping author notes and adds the essay versions table", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 7);
    await db.execute(
      `INSERT INTO novel_author_notes (id, content, source, created_at, updated_at)
       VALUES ('a1', '埋下玉佩', 'manual', 't', 't')`,
    );
    expect(await runMigrations(db, 8)).toEqual({ from: 7, to: 8 });
    expect(
      await db.select("SELECT id, content, target_chapter_id FROM novel_author_notes"),
    ).toEqual([{ id: "a1", content: "埋下玉佩", target_chapter_id: null }]);
    expect(await db.select("SELECT * FROM ielts_essay_versions")).toEqual([]);
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration008Polish.up(db)).resolves.toBeUndefined();
  });
});

describe("migration 009 (phase 9 rewrite)", () => {
  it("upgrades v8 to v9 keeping scores and essays, and adds the rewrite table", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 8);
    await db.execute(
      `INSERT INTO ielts_essays (id, task_type, title, topic, content, word_count, created_at, updated_at)
       VALUES ('e1', 'task2', '', 'Topic', 'Original essay.', 2, 't', 't')`,
    );
    await db.execute(
      `INSERT INTO ielts_score_records
        (id, essay_id, essay_label, message_id, task_type, overall_band, essay_deleted, created_at)
       VALUES ('s1', 'e1', 'Topic', 'm1', 'task2', 6, 0, 't')`,
    );
    expect(await runMigrations(db, 9)).toEqual({ from: 8, to: 9 });
    expect(await db.select("SELECT id, content FROM ielts_essays")).toEqual([
      { id: "e1", content: "Original essay." },
    ]);
    expect(await db.select("SELECT id, overall_band, is_rewrite FROM ielts_score_records")).toEqual(
      [{ id: "s1", overall_band: 6, is_rewrite: 0 }],
    );
    expect(await db.select("SELECT * FROM ielts_essay_rewrites")).toEqual([]);
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration009Rewrite.up(db)).resolves.toBeUndefined();
  });
});

describe("migration 010 (phase 10 phrase book)", () => {
  it("upgrades v9 to v10 keeping essays and adds the phrase book table", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 9);
    await db.execute(
      `INSERT INTO ielts_essays (id, task_type, title, topic, content, word_count, created_at, updated_at)
       VALUES ('e1', 'task2', '', 'Topic', 'Original essay.', 2, 't', 't')`,
    );
    expect(await runMigrations(db, 10)).toEqual({ from: 9, to: 10 });
    expect(await db.select("SELECT id, content FROM ielts_essays")).toEqual([
      { id: "e1", content: "Original essay." },
    ]);
    expect(await db.select("SELECT * FROM ielts_phrase_book")).toEqual([]);
  });

  it("can be re-run safely", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    await expect(migration010PhraseBook.up(db)).resolves.toBeUndefined();
  });
});

describe("backup before migration", () => {
  async function databaseAtV2WithNovel() {
    const db = await createSqlJsDatabase();
    await runMigrations(db, 2);
    await db.execute(
      "INSERT INTO novels (id, title, created_at, updated_at) VALUES ($1, $2, $3, $3)",
      ["n1", "雨城", "2026-12-10T00:00:00.000Z"],
    );
    return db;
  }

  it("backs up the old database before running any migration", async () => {
    const db = await databaseAtV2WithNovel();
    const versionsSeenByBackup: number[] = [];
    const result = await runMigrationsWithBackup(db, async (from) => {
      versionsSeenByBackup.push(from, await getCurrentSchemaVersion(db));
    });
    expect(versionsSeenByBackup).toEqual([2, 2]);
    expect(result).toEqual({ from: 2, to: LATEST_SCHEMA_VERSION, backedUp: true });
  });

  it("does not migrate and reports a clear error when the backup fails", async () => {
    const db = await databaseAtV2WithNovel();
    const error = await runMigrationsWithBackup(db, async () => {
      throw new Error("磁盘已满");
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MigrationBackupError);
    expect((error as MigrationBackupError).message).toContain("自动备份失败");
    expect((error as MigrationBackupError).message).toContain("本次没有升级数据库");
    expect((error as MigrationBackupError).message).toContain("磁盘已满");
    expect(await getCurrentSchemaVersion(db)).toBe(2);
    const tables = await db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'novel_chat_messages'",
    );
    expect(tables).toEqual([]);
    const novels = await db.select<{ title: string }>("SELECT title FROM novels");
    expect(novels).toEqual([{ title: "雨城" }]);
  });

  it("can upgrade on retry after the backup succeeds", async () => {
    const db = await databaseAtV2WithNovel();
    await expect(
      runMigrationsWithBackup(db, async () => Promise.reject(new Error("locked"))),
    ).rejects.toBeInstanceOf(MigrationBackupError);
    const retried = await runMigrationsWithBackup(db, async () => undefined);
    expect(retried.to).toBe(LATEST_SCHEMA_VERSION);
  });

  it("skips the backup when there is nothing to migrate", async () => {
    const db = await createSqlJsDatabase();
    await runMigrations(db);
    const backup = vi.fn();
    const result = await runMigrationsWithBackup(db, backup);
    expect(backup).not.toHaveBeenCalled();
    expect(result.backedUp).toBe(false);
  });

  it("skips the backup for a brand-new empty database", async () => {
    const db = await createSqlJsDatabase();
    const backup = vi.fn();
    const result = await runMigrationsWithBackup(db, backup);
    expect(backup).not.toHaveBeenCalled();
    expect(result).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION, backedUp: false });
  });
});
