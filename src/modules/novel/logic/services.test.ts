import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import type { SqlDatabase } from "../../../shared/db/migrate";
import {
  countBookReplacements,
  executeBookReplace,
  ReplaceCountChangedError,
  searchBook,
} from "./bookReplaceService";
import * as chapterService from "./chapterService";
import * as infoService from "./infoService";
import * as novelService from "./novelService";
import * as recycleService from "./recycleService";
import * as revisionService from "./revisionService";
import { REVISION_LIMIT_PER_CHAPTER } from "../constants";

let db: SqlDatabase;

beforeEach(async () => {
  db = await useFreshTestDatabase();
});

afterEach(() => setDatabaseForTests(null));

async function firstChapterId(novelId: string): Promise<string> {
  const [chapter] = await chapterService.listChapters(novelId);
  if (!chapter) throw new Error("no chapter");
  return chapter.id;
}

describe("novels and chapters", () => {
  it("creates a novel with an automatic 第一章 and a default title", async () => {
    const novel = await novelService.createNovel("  ");
    expect(novel.title).toBe("未命名小说");
    const chapters = await chapterService.listChapters(novel.id);
    expect(chapters.map((c) => c.title)).toEqual(["第一章"]);
  });

  it("saves chapter content with word counts that feed the bookshelf totals", async () => {
    const novel = await novelService.createNovel("长夜");
    const chapterId = await firstChapterId(novel.id);
    const result = await chapterService.saveChapterContent(
      novel.id,
      chapterId,
      "雨下了一夜。\n天亮了。",
    );
    expect(result.wordCount).toBe(10);
    expect(await chapterService.loadChapterContent(chapterId)).toBe("雨下了一夜。\n天亮了。");
    const second = await chapterService.createChapter(novel.id);
    expect(second.title).toBe("第二章");
    await chapterService.saveChapterContent(novel.id, second.id, "两个字");
    const [summary] = await novelService.listNovels();
    expect(summary).toMatchObject({ title: "长夜", totalWords: 13, chapterCount: 2 });
  });

  it("renames with defaults and reorders chapters", async () => {
    const novel = await novelService.createNovel("书");
    const first = await firstChapterId(novel.id);
    const second = (await chapterService.createChapter(novel.id)).id;
    expect(await chapterService.renameChapter(first, "")).toBe("未命名章节");
    await chapterService.reorderChapters([second, first]);
    expect((await chapterService.listChapters(novel.id)).map((c) => c.id)).toEqual([second, first]);
    expect(await novelService.renameNovel(novel.id, " 新名 ")).toBe("新名");
  });

  it("filters the bookshelf by title", async () => {
    await novelService.createNovel("长夜行");
    await novelService.createNovel("白昼");
    const all = await novelService.listNovels();
    expect(novelService.filterNovelsByTitle(all, "夜").map((n) => n.title)).toEqual(["长夜行"]);
    expect(novelService.filterNovelsByTitle(all, "")).toHaveLength(2);
  });
});

describe("recycle bin", () => {
  it("restores a deleted novel with all chapters and info intact", async () => {
    const novel = await novelService.createNovel("要删的书");
    const chapterId = await firstChapterId(novel.id);
    await chapterService.saveChapterContent(novel.id, chapterId, "珍贵的正文");
    await infoService.addCharacter(novel.id);

    await novelService.deleteNovel(novel.id);
    expect(await novelService.listNovels()).toEqual([]);
    const [entry] = await recycleService.listRecycleEntries();
    expect(entry).toMatchObject({ itemType: "novel", title: "要删的书" });

    await recycleService.restoreRecycleEntry(entry!.id);
    expect((await novelService.listNovels()).map((n) => n.title)).toEqual(["要删的书"]);
    expect(await chapterService.loadChapterContent(chapterId)).toBe("珍贵的正文");
    expect(await infoService.listCharacters(novel.id)).toHaveLength(1);
    expect(await recycleService.listRecycleEntries()).toEqual([]);
  });

  it("deletes a chapter with a before_delete snapshot and restores it", async () => {
    const novel = await novelService.createNovel("书");
    const chapterId = await firstChapterId(novel.id);
    await chapterService.saveChapterContent(novel.id, chapterId, "第一章的内容");
    await chapterService.deleteChapter(chapterId);
    expect(await chapterService.listChapters(novel.id)).toEqual([]);

    const revisions = await revisionService.listRevisions(chapterId);
    expect(revisions.map((r) => r.reason)).toEqual(["before_delete"]);

    const [entry] = await recycleService.listRecycleEntries();
    expect(entry).toMatchObject({ itemType: "chapter", title: "第一章", novelTitle: "书" });
    await recycleService.restoreRecycleEntry(entry!.id);
    expect(await chapterService.loadChapterContent(chapterId)).toBe("第一章的内容");
    expect(await chapterService.listChapters(novel.id)).toHaveLength(1);
  });

  it("shows the novel's current title on recycled chapters after a rename", async () => {
    const novel = await novelService.createNovel("旧书名");
    await chapterService.createChapter(novel.id);
    await chapterService.deleteChapter(await firstChapterId(novel.id));
    await novelService.renameNovel(novel.id, "新书名");
    const [entry] = await recycleService.listRecycleEntries();
    expect(entry).toMatchObject({ itemType: "chapter", novelTitle: "新书名" });
  });

  it("refuses to restore a chapter while its novel is still in the bin", async () => {
    const novel = await novelService.createNovel("书");
    const chapterId = await firstChapterId(novel.id);
    await chapterService.deleteChapter(chapterId);
    await novelService.deleteNovel(novel.id);
    const chapterEntry = (await recycleService.listRecycleEntries()).find(
      (e) => e.itemType === "chapter",
    );
    await expect(recycleService.restoreRecycleEntry(chapterEntry!.id)).rejects.toThrow(
      "请先在回收站恢复所属小说",
    );
  });

  it("restores deleted characters and setting entries with all fields", async () => {
    const novel = await novelService.createNovel("书");
    const character = await infoService.addCharacter(novel.id);
    await infoService.updateCharacter(character, "personality", "沉默寡言");
    const entry = await infoService.addSettingEntry(novel.id);
    await infoService.updateSettingEntry(entry, "content", "灵力分九品");

    await infoService.deleteCharacter(character.id);
    await infoService.deleteSettingEntry(entry.id);
    expect(await infoService.listCharacters(novel.id)).toEqual([]);
    expect(await infoService.listSettingEntries(novel.id)).toEqual([]);

    for (const item of await recycleService.listRecycleEntries()) {
      await recycleService.restoreRecycleEntry(item.id);
    }
    expect((await infoService.listCharacters(novel.id))[0]?.personality).toBe("沉默寡言");
    expect((await infoService.listSettingEntries(novel.id))[0]?.content).toBe("灵力分九品");
  });

  it("purging a novel removes its data and its other bin entries", async () => {
    const novel = await novelService.createNovel("书");
    const chapterId = await firstChapterId(novel.id);
    await chapterService.deleteChapter(chapterId);
    await novelService.deleteNovel(novel.id);
    const novelEntry = (await recycleService.listRecycleEntries()).find(
      (e) => e.itemType === "novel",
    );
    await recycleService.purgeRecycleEntry(novelEntry!.id);
    expect(await recycleService.listRecycleEntries()).toEqual([]);
    const rows = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM novel_chapters");
    expect(rows[0]?.n).toBe(0);
  });

  it("purges only entries older than 30 days on startup", async () => {
    const oldNovel = await novelService.createNovel("旧");
    const newNovel = await novelService.createNovel("新");
    await novelService.deleteNovel(oldNovel.id);
    await novelService.deleteNovel(newNovel.id);
    await db.execute("UPDATE recycle_bin SET deleted_at = $1 WHERE item_id = $2", [
      "2026-10-01T00:00:00.000Z",
      oldNovel.id,
    ]);
    const purged = await recycleService.purgeExpiredRecycleEntries(
      new Date("2026-12-11T00:00:00.000Z"),
    );
    expect(purged).toBe(1);
    expect((await recycleService.listRecycleEntries()).map((e) => e.title)).toEqual(["新"]);
  });

  it("does not touch other modules' recycle entries", async () => {
    await db.execute(
      "INSERT INTO recycle_bin (id, item_type, item_id, payload, deleted_at, module) VALUES ('x', 'essay', 'e1', '{}', '2020-01-01T00:00:00.000Z', 'ielts')",
    );
    expect(await recycleService.listRecycleEntries()).toEqual([]);
    await recycleService.purgeExpiredRecycleEntries(new Date());
    const rows = await db.select<{ id: string }>("SELECT id FROM recycle_bin");
    expect(rows).toEqual([{ id: "x" }]);
  });
});

describe("revisions", () => {
  it("auto snapshots only when content changed since the last snapshot", async () => {
    const novel = await novelService.createNovel("书");
    const chapterId = await firstChapterId(novel.id);
    expect(await revisionService.autoSnapshotIfChanged(chapterId, "")).toBeNull();
    expect(await revisionService.autoSnapshotIfChanged(chapterId, "第一稿")).not.toBeNull();
    expect(await revisionService.autoSnapshotIfChanged(chapterId, "第一稿")).toBeNull();
    expect(await revisionService.autoSnapshotIfChanged(chapterId, "第二稿")).not.toBeNull();
    expect(await revisionService.listRevisions(chapterId)).toHaveLength(2);
  });

  it("restoring a version snapshots the current text first", async () => {
    const novel = await novelService.createNovel("书");
    const chapterId = await firstChapterId(novel.id);
    const v1 = await revisionService.createSnapshot(chapterId, "旧版本", "manual");
    await chapterService.saveChapterContent(novel.id, chapterId, "误改后的版本");

    const restored = await revisionService.restoreRevision(novel.id, v1.id, "误改后的版本");
    expect(restored.content).toBe("旧版本");
    expect(await chapterService.loadChapterContent(chapterId)).toBe("旧版本");
    const list = await revisionService.listRevisions(chapterId);
    expect(list.map((r) => r.reason).sort()).toEqual(["before_restore", "manual"]);
    const beforeRestore = list.find((r) => r.reason === "before_restore");
    expect((await revisionService.getRevision(beforeRestore!.id))?.content).toBe("误改后的版本");
  });

  it("keeps at most 50 snapshots per chapter without deleting manual ones", async () => {
    const novel = await novelService.createNovel("书");
    const chapterId = await firstChapterId(novel.id);
    await revisionService.createSnapshot(chapterId, "手动", "manual");
    for (let i = 0; i < REVISION_LIMIT_PER_CHAPTER + 5; i += 1) {
      await revisionService.createSnapshot(chapterId, `自动${i}`, "auto");
    }
    const list = await revisionService.listRevisions(chapterId);
    expect(list).toHaveLength(REVISION_LIMIT_PER_CHAPTER);
    expect(list.some((r) => r.reason === "manual")).toBe(true);
  });
});

describe("whole-book replace", () => {
  it("counts, snapshots every affected chapter, then replaces", async () => {
    const novel = await novelService.createNovel("书");
    const c1 = await firstChapterId(novel.id);
    const c2 = (await chapterService.createChapter(novel.id)).id;
    await chapterService.saveChapterContent(novel.id, c1, "林远说：林远来了。");
    await chapterService.saveChapterContent(novel.id, c2, "无关内容");

    expect(await searchBook(novel.id, "林远", { caseSensitive: true })).toHaveLength(2);
    const count = await countBookReplacements(novel.id, "林远", "沈舟", { caseSensitive: true });
    expect(count).toBe(2);
    const changed = await executeBookReplace(
      novel.id,
      "林远",
      "沈舟",
      { caseSensitive: true },
      count,
    );

    expect(changed.map((c) => c.chapterId)).toEqual([c1]);
    expect(await chapterService.loadChapterContent(c1)).toBe("沈舟说：沈舟来了。");
    expect(await chapterService.loadChapterContent(c2)).toBe("无关内容");
    const [snapshot] = await revisionService.listRevisions(c1);
    expect(snapshot?.reason).toBe("before_replace");
    expect((await revisionService.getRevision(snapshot!.id))?.content).toBe("林远说：林远来了。");
    expect(await revisionService.listRevisions(c2)).toEqual([]);
  });

  it("aborts without changes when the count changed after confirmation", async () => {
    const novel = await novelService.createNovel("书");
    const c1 = await firstChapterId(novel.id);
    await chapterService.saveChapterContent(novel.id, c1, "甲甲甲");
    await expect(
      executeBookReplace(novel.id, "甲", "乙", { caseSensitive: true }, 2),
    ).rejects.toBeInstanceOf(ReplaceCountChangedError);
    expect(await chapterService.loadChapterContent(c1)).toBe("甲甲甲");
    expect(await revisionService.listRevisions(c1)).toEqual([]);
  });
});
