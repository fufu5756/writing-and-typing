import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  copyRowsBetween,
  countImportContents,
  prepareMergedDatabase,
  prepareOverwriteDatabase,
} from "../shared/backup/importMerge";
import { setDatabaseForTests } from "../shared/db/client";
import { runMigrations, type SqlDatabase } from "../shared/db/migrate";
import { createSqlJsDatabase } from "../shared/db/sqlJsDatabase";
import { IMPORT_SPECS } from "./importSpecs";

const T = "2026-12-11T00:00:00.000Z";
let counter = 0;

async function freshDb(): Promise<SqlDatabase> {
  const db = await createSqlJsDatabase();
  await runMigrations(db);
  return db;
}

async function cloneDb(from: SqlDatabase): Promise<SqlDatabase> {
  const to = await freshDb();
  const tables = await from.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_version'",
  );
  const list = [];
  for (const { name } of tables) {
    const cols = await from.select<{ name: string }>(`PRAGMA table_info(${name})`);
    list.push({ table: name, columns: cols.map((c) => c.name) });
  }
  // 父表在前
  list.sort((a, b) => order(a.table) - order(b.table));
  await copyRowsBetween(from, to)(list);
  return to;
}

function order(table: string): number {
  const all = IMPORT_SPECS.flatMap((m) => m.tables.map((t) => t.table));
  const index = all.indexOf(table);
  return index === -1 ? 1000 : index;
}

async function addNovel(db: SqlDatabase, id: string, title: string, chapters: string[]) {
  await db.execute(
    "INSERT INTO novels (id, title, cover_file, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)",
    [id, title, `cover-${id}.jpg`, T],
  );
  for (const [index, content] of chapters.entries()) {
    await db.execute(
      `INSERT INTO novel_chapters (id, novel_id, title, content, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [`${id}-c${index}`, id, `第${index + 1}章`, content, index, T],
    );
    await db.execute(
      `INSERT INTO chapter_revisions (id, chapter_id, content, word_count, reason, created_at)
       VALUES ($1, $2, $3, 1, 'manual', $4)`,
      [`${id}-r${index}`, `${id}-c${index}`, content, T],
    );
  }
  await db.execute(
    `INSERT INTO novel_author_notes (id, novel_id, chapter_id, target_chapter_id, content, source, created_at, updated_at)
     VALUES ($1, $2, $3, $3, '伏笔', 'manual', $4, $4)`,
    [`${id}-note`, id, `${id}-c0`, T],
  );
}

async function merge(staged: SqlDatabase, current: SqlDatabase) {
  return prepareMergedDatabase(staged, current, IMPORT_SPECS, {
    newId: () => `new${++counter}`,
    now: () => T,
    copyCurrentRows: copyRowsBetween(current, staged),
  });
}

beforeEach(() => {
  counter = 0;
});

afterEach(() => setDatabaseForTests(null));

describe("importing a backup — merge keeps both sides (§16.2.5)", () => {
  it("keeps identical novels once, adds missing ones, and saves a changed one as a copy with its chapters", async () => {
    const current = await freshDb();
    await addNovel(current, "same", "雨城", ["一"]);
    await addNovel(current, "edited", "山海", ["本机改过的正文"]);
    const staged = await cloneDb(current);
    await staged.execute(
      "UPDATE novel_chapters SET content = '备份里的旧正文' WHERE id = 'edited-c0'",
    );
    await addNovel(staged, "onlyBackup", "旧稿", ["备份独有"]);
    await addNovel(current, "onlyHere", "新书", ["本机独有"]);

    const result = await merge(staged, current);

    const novels = await staged.select<{ id: string; title: string; cover_file: string }>(
      "SELECT id, title, cover_file FROM novels ORDER BY title",
    );
    expect(novels.map((n) => n.title).sort()).toEqual(
      ["雨城", "山海", "山海（导入的副本）", "旧稿", "新书"].sort(),
    );
    const copy = novels.find((n) => n.title === "山海（导入的副本）")!;
    expect(copy.id).not.toBe("edited");
    const copyChapters = await staged.select<{ id: string; content: string }>(
      "SELECT id, content FROM novel_chapters WHERE novel_id = $1",
      [copy.id],
    );
    expect(copyChapters.map((c) => c.content)).toEqual(["备份里的旧正文"]);
    expect(copyChapters[0]!.id).not.toBe("edited-c0");
    const copyRevisions = await staged.select<{ content: string }>(
      "SELECT content FROM chapter_revisions WHERE chapter_id = $1",
      [copyChapters[0]!.id],
    );
    expect(copyRevisions).toEqual([{ content: "本机改过的正文" }]);
    const copyNote = await staged.select<{ chapter_id: string; target_chapter_id: string }>(
      "SELECT chapter_id, target_chapter_id FROM novel_author_notes WHERE novel_id = $1",
      [copy.id],
    );
    expect(copyNote).toEqual([
      { chapter_id: copyChapters[0]!.id, target_chapter_id: copyChapters[0]!.id },
    ]);
    expect(
      await staged.select("SELECT content FROM novel_chapters WHERE id = 'edited-c0'"),
    ).toEqual([{ content: "本机改过的正文" }]);
    expect(copy.cover_file).toMatch(/^copy-.+-cover-edited\.jpg$/);
    expect(result.fileCopies).toEqual([
      { dir: "covers", from: "cover-edited.jpg", to: copy.cover_file },
    ]);
    expect(result.copies).toBe(1);
    expect(result.identical).toBeGreaterThanOrEqual(1);
  });

  it("keeps the recycle bin entries of a novel saved as a copy, pointing at the copy", async () => {
    const current = await freshDb();
    await addNovel(current, "edited", "山海", ["一", "被删的章"]);
    await current.execute("UPDATE novel_chapters SET deleted_at = $1 WHERE id = 'edited-c1'", [T]);
    await current.execute(
      `INSERT INTO recycle_bin (id, item_type, item_id, payload, deleted_at, module) VALUES
       ('bin-chapter', 'chapter', 'edited-c1', '{"title":"第2章","novelId":"edited","novelTitle":"山海"}', $1, 'novel'),
       ('bin-character', 'character', 'char-1', '{"character":{"id":"char-1","novelId":"edited","name":"阿青"},"novelTitle":"山海"}', $1, 'novel')`,
      [T],
    );
    const staged = await cloneDb(current);
    await current.execute("UPDATE novels SET title = '山海·修订' WHERE id = 'edited'");

    await merge(staged, current);

    const [copy] = await staged.select<{ id: string }>(
      "SELECT id FROM novels WHERE title = '山海（导入的副本）'",
    );
    const [deletedCopyChapter] = await staged.select<{ id: string }>(
      "SELECT id FROM novel_chapters WHERE novel_id = $1 AND deleted_at IS NOT NULL",
      [copy!.id],
    );
    const bin = await staged.select<{
      id: string;
      item_type: string;
      item_id: string;
      payload: string;
    }>("SELECT id, item_type, item_id, payload FROM recycle_bin ORDER BY item_type, id");
    expect(bin).toHaveLength(4);
    const mine = bin.filter((row) => row.id.startsWith("bin-"));
    expect(mine.map((row) => row.item_id).sort()).toEqual(["char-1", "edited-c1"]);
    const copies = bin.filter((row) => !row.id.startsWith("bin-"));
    const chapterEntry = copies.find((row) => row.item_type === "chapter")!;
    expect(chapterEntry.item_id).toBe(deletedCopyChapter!.id);
    expect(JSON.parse(chapterEntry.payload).novelId).toBe(copy!.id);
    const characterEntry = copies.find((row) => row.item_type === "character")!;
    const character = JSON.parse(characterEntry.payload).character;
    expect(character.novelId).toBe(copy!.id);
    expect(character.id).toBe(characterEntry.item_id);
    expect(character.id).not.toBe("char-1");
  });

  it("merges flat records: same typing result once, notebook pages renumbered, presets copied", async () => {
    const current = await freshDb();
    await current.execute(
      `INSERT INTO typing_test_results (id, content_snapshot, char_count, error_count, accuracy, backspace_count, duration_ms, created_at)
       VALUES ('r1', 'abc', 3, 0, 100, 0, 1000, $1)`,
      [T],
    );
    await current.execute(
      "INSERT INTO typing_presets (id, name, content, created_at, updated_at) VALUES ('p1', '模板', 'new', $1, $1)",
      [T],
    );
    const staged = await cloneDb(current);
    await staged.execute("UPDATE typing_presets SET content = 'old' WHERE id = 'p1'");
    await staged.execute(
      `INSERT INTO free_practice_pages (id, notebook_id, page_number, content, created_at, updated_at)
       VALUES ('backupPage', 'default', 1, 'from backup', $1, $1)`,
      [T],
    );
    await current.execute(
      `INSERT INTO free_practice_pages (id, notebook_id, page_number, content, created_at, updated_at)
       VALUES ('herePage', 'default', 1, 'here', $1, $1)`,
      [T],
    );

    await merge(staged, current);

    expect(await staged.select("SELECT id FROM typing_test_results")).toEqual([{ id: "r1" }]);
    expect(await staged.select("SELECT name, content FROM typing_presets ORDER BY name")).toEqual([
      { name: "模板", content: "new" },
      { name: "模板（导入的副本）", content: "old" },
    ]);
    expect(
      await staged.select("SELECT id, page_number FROM free_practice_pages ORDER BY page_number"),
    ).toEqual([
      { id: "herePage", page_number: 1 },
      { id: "backupPage", page_number: 2 },
    ]);
  });

  it("adds imported memory versions to the history but keeps this machine's version current", async () => {
    const current = await freshDb();
    const memory = (db: SqlDatabase, id: string, version: number, content: string) =>
      db.execute(
        "INSERT INTO novel_core_memory (id, version, content, reason, created_at) VALUES ($1, $2, $3, 'compact', $4)",
        [id, version, content, T],
      );
    await memory(current, "m1", 1, "共同的第一版");
    const staged = await cloneDb(current);
    await memory(current, "m2", 2, "本机的第二版");
    await memory(staged, "m2b", 2, "备份里的第二版");

    await merge(staged, current);

    const rows = await staged.select<{ version: number; content: string; reason: string }>(
      "SELECT version, content, reason FROM novel_core_memory ORDER BY version",
    );
    expect(rows).toEqual([
      { version: 1, content: "共同的第一版", reason: "compact" },
      { version: 2, content: "本机的第二版", reason: "compact" },
      { version: 3, content: "备份里的第二版", reason: "compact" },
      { version: 4, content: "本机的第二版", reason: "restore" },
    ]);
  });

  it("copies a changed essay with its chat and renames its image files", async () => {
    const current = await freshDb();
    await current.execute(
      "INSERT INTO ielts_essays (id, task_type, title, topic, content, created_at, updated_at) VALUES ('e1', 'task2', '', 'Cities', 'v2', $1, $1)",
      [T],
    );
    await current.execute(
      "INSERT INTO ielts_chat_messages (id, essay_id, role, content, created_at, updated_at) VALUES ('m1', 'e1', 'user', 'hi', $1, $1)",
      [T],
    );
    await current.execute(
      "INSERT INTO ielts_chat_images (id, essay_id, message_id, file_name, mime_type, created_at) VALUES ('i1', 'e1', 'm1', 'img-i1.jpg', 'image/jpeg', $1)",
      [T],
    );
    await current.execute(
      `INSERT INTO ielts_score_records (id, essay_id, essay_label, message_id, task_type, overall_band, created_at)
       VALUES ('s1', 'e1', 'Cities', 'm1', 'task2', 6.5, $1)`,
      [T],
    );
    await current.execute(
      `INSERT INTO ielts_essay_rewrites (id, essay_id, content, word_count, created_at, updated_at)
       VALUES ('r1', 'e1', 'Rewrite draft.', 2, $1, $1)`,
      [T],
    );
    const staged = await cloneDb(current);
    await staged.execute("UPDATE ielts_essays SET content = 'v1' WHERE id = 'e1'");

    const result = await merge(staged, current);

    const essays = await staged.select<{ id: string; title: string; content: string }>(
      "SELECT id, title, content FROM ielts_essays ORDER BY content",
    );
    expect(essays.map((e) => [e.title, e.content])).toEqual([
      ["Cities（导入的副本）", "v1"],
      ["", "v2"],
    ]);
    const copyId = essays[0]!.id;
    const [image] = await staged.select<{ file_name: string; message_id: string }>(
      "SELECT file_name, message_id FROM ielts_chat_images WHERE essay_id = $1",
      [copyId],
    );
    expect(image!.file_name).not.toBe("img-i1.jpg");
    expect(result.fileCopies).toContainEqual({
      dir: "ielts-images",
      from: "img-i1.jpg",
      to: image!.file_name,
    });
    const [score] = await staged.select<{ message_id: string }>(
      "SELECT message_id FROM ielts_score_records WHERE essay_id = $1",
      [copyId],
    );
    expect(score!.message_id).toBe(image!.message_id);
    expect(score!.message_id).not.toBe("m1");
    expect(await staged.select("SELECT COUNT(*) AS n FROM ielts_score_records")).toEqual([
      { n: 2 },
    ]);
    const rewrites = await staged.select<{ essay_id: string; content: string }>(
      "SELECT essay_id, content FROM ielts_essay_rewrites ORDER BY content",
    );
    expect(rewrites).toHaveLength(2);
    expect(rewrites.every((row) => row.content === "Rewrite draft.")).toBe(true);
    expect(rewrites.map((row) => row.essay_id).sort()).toEqual(essays.map((e) => e.id).sort());
  });

  it("keeps phrase book rows from both machines when merging", async () => {
    const current = await freshDb();
    await current.execute(
      `INSERT INTO ielts_phrase_book (id, category, content, note, created_at, updated_at)
       VALUES ('p-here', 'vocab', '本机短语', '', $1, $1)`,
      [T],
    );
    const staged = await freshDb();
    await staged.execute(
      `INSERT INTO ielts_phrase_book (id, category, content, note, created_at, updated_at)
       VALUES ('p-backup', 'pattern', '备份短语', '', $1, $1)`,
      [T],
    );
    await merge(staged, current);
    const rows = await staged.select<{ content: string }>(
      "SELECT content FROM ielts_phrase_book ORDER BY content",
    );
    expect(rows.map((row) => row.content)).toEqual(["备份短语", "本机短语"]);
  });

  it("keeps this machine's settings when merging", async () => {
    const current = await freshDb();
    await current.execute(
      "INSERT INTO app_settings (key, value, updated_at) VALUES ('app_settings_v1', '{\"appTitle\":\"本机\"}', $1)",
      [T],
    );
    const staged = await freshDb();
    await staged.execute(
      "INSERT INTO app_settings (key, value, updated_at) VALUES ('app_settings_v1', '{\"appTitle\":\"备份\"}', $1)",
      [T],
    );
    await merge(staged, current);
    expect(await staged.select("SELECT value FROM app_settings")).toEqual([
      { value: '{"appTitle":"本机"}' },
    ]);
  });
});

describe("import specs cover the whole database", () => {
  it("every table is registered by some module (otherwise merging would drop its rows)", async () => {
    const db = await freshDb();
    const tables = await db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    const shared = ["schema_version", "app_settings", "recycle_bin"];
    const registered = IMPORT_SPECS.flatMap((m) => m.tables.map((t) => t.table));
    const missing = tables
      .map((t) => t.name)
      .filter((n) => !shared.includes(n) && !registered.includes(n));
    expect(missing).toEqual([]);
  });
});

describe("importing a backup — overwrite", () => {
  it("uses the backup's data and settings but keeps this machine's API keys", async () => {
    const current = await freshDb();
    await current.execute(
      "INSERT INTO app_settings (key, value, updated_at) VALUES ('app_settings_v1', $1, $2)",
      [JSON.stringify({ appTitle: "本机", providers: { deepseek: { apiKey: "sk-mine" } } }), T],
    );
    const staged = await freshDb();
    await staged.execute(
      "INSERT INTO app_settings (key, value, updated_at) VALUES ('app_settings_v1', $1, $2)",
      [JSON.stringify({ appTitle: "备份", providers: { deepseek: { apiKey: "" } } }), T],
    );
    await prepareOverwriteDatabase(staged, current);
    const [row] = await staged.select<{ value: string }>("SELECT value FROM app_settings");
    expect(JSON.parse(row!.value)).toEqual({
      appTitle: "备份",
      providers: { deepseek: { apiKey: "sk-mine" } },
    });
  });

  it("keeps the backup's phrase book when overwriting", async () => {
    const current = await freshDb();
    await current.execute(
      `INSERT INTO ielts_phrase_book (id, category, content, note, created_at, updated_at)
       VALUES ('p-here', 'mistake', '本机易错', '', $1, $1)`,
      [T],
    );
    const staged = await freshDb();
    await staged.execute(
      `INSERT INTO ielts_phrase_book (id, category, content, note, created_at, updated_at)
       VALUES ('p-backup', 'vocab', '备份词汇', '', $1, $1)`,
      [T],
    );
    await prepareOverwriteDatabase(staged, current);
    expect(await staged.select("SELECT id, content FROM ielts_phrase_book")).toEqual([
      { id: "p-backup", content: "备份词汇" },
    ]);
  });

  it("counts what the backup contains for the confirmation dialog", async () => {
    const db = await freshDb();
    await addNovel(db, "n", "雨城", ["一", "二"]);
    const counts = await countImportContents(db, IMPORT_SPECS);
    expect(counts.slice(0, 2)).toEqual([
      { label: "小说", count: 1 },
      { label: "章节", count: 2 },
    ]);
  });
});
