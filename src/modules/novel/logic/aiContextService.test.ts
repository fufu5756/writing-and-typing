import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import type { SqlDatabase } from "../../../shared/db/migrate";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { insertChatMessage } from "../data/chatMessageRepository";
import { CURRENT_MARK } from "./aiContext";
import { buildNovelAiRequest } from "./aiContextService";
import * as chapterService from "./chapterService";
import * as infoService from "./infoService";
import { addAuthorNote, saveCoreMemoryByUser } from "./memoryService";
import * as novelService from "./novelService";
import { CURSOR_MARK } from "./position";

let db: SqlDatabase;

beforeEach(async () => {
  db = await useFreshTestDatabase();
});

afterEach(() => setDatabaseForTests(null));

async function seed() {
  const rain = await novelService.createNovel("长夜");
  await novelService.updateSynopsis(rain.id, "雨城往事");
  const [first] = await chapterService.listChapters(rain.id);
  await chapterService.saveChapterContent(rain.id, first!.id, "林雨推开了门。");
  const deletedChapter = await chapterService.createChapter(rain.id);
  await chapterService.saveChapterContent(rain.id, deletedChapter.id, "被删掉的章节");
  await chapterService.deleteChapter(deletedChapter.id);
  const hero = await infoService.addCharacter(rain.id);
  await infoService.updateCharacter(hero, "name", "林雨");
  await infoService.updateCharacter(hero, "role", "主角");
  const place = await infoService.addSettingEntry(rain.id);
  await infoService.updateSettingEntry(place, "name", "雨城");

  const sun = await novelService.createNovel("白昼");
  const [sunChapter] = await chapterService.listChapters(sun.id);
  await chapterService.saveChapterContent(sun.id, sunChapter!.id, "太阳升起。");

  const gone = await novelService.createNovel("已删除的书");
  await novelService.deleteNovel(gone.id);

  return { rain, first: first!, sun };
}

const base = { history: [], question: "林雨是谁？", contextLimit: 64000 };

function text(result: Awaited<ReturnType<typeof buildNovelAiRequest>>): string {
  return result.messages.map((m) => m.content).join("\n");
}

describe("buildNovelAiRequest", () => {
  it("reads every non-deleted novel with characters, settings, chapter text, memory and notes", async () => {
    const { rain, first } = await seed();
    await saveCoreMemoryByUser("林雨怕水");
    await addAuthorNote({
      novelId: rain.id,
      chapterId: first.id,
      content: "第 20 章回收那封信",
      originalQuote: "这里埋个伏笔",
      status: "open",
    });
    const result = await buildNovelAiRequest({
      ...base,
      scope: "all",
      currentNovelId: rain.id,
      currentChapterId: first.id,
    });
    const all = text(result);
    expect(all).toContain("林雨推开了门。");
    expect(all).toContain("太阳升起。");
    expect(all).toContain("身份 / 角色：主角");
    expect(all).toContain("1. 雨城");
    expect(all).toContain("简介：雨城往事");
    expect(all).toContain(`《长夜》${CURRENT_MARK}`);
    expect(all).toContain("林雨怕水");
    expect(all).toContain("第 20 章回收那封信");
    expect(all).not.toContain("被删掉的章节");
    expect(all).not.toContain("已删除的书");
    expect(result.label).toBe("全文原文");
    expect(result.totalChapters).toBe(2);
  });

  it("limits to the current novel, uses the editor's unsaved text and the saved cursor", async () => {
    const { rain, first } = await seed();
    const result = await buildNovelAiRequest({
      ...base,
      scope: "current",
      currentNovelId: rain.id,
      currentChapterId: first.id,
      liveChapterContent: "刚刚打的字还没保存",
      cursor: { anchor: 4, head: 4 },
    });
    const all = text(result);
    expect(all).toContain(`刚刚打的${CURSOR_MARK}字还没保存`);
    expect(all).not.toContain("林雨推开了门。");
    expect(all).not.toContain("太阳升起。");
    expect(result.label).toBe("当前小说全文原文");
    expect(result.position?.focusLabel).toContain("第1章");
  });

  it("falls back to all novels on the bookshelf even when scope is current", async () => {
    await seed();
    const result = await buildNovelAiRequest({
      ...base,
      scope: "current",
      currentNovelId: null,
      currentChapterId: null,
    });
    expect(result.totalChapters).toBe(2);
    expect(text(result)).toContain("作者当前没有打开任何小说");
  });

  it("includes volume titles", async () => {
    const { rain, first } = await seed();
    const now = new Date().toISOString();
    await db.execute(
      "INSERT INTO novel_volumes (id, novel_id, title, sort_order, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $4)",
      ["vol-1", rain.id, "第一卷 雨季", now],
    );
    await db.execute("UPDATE novel_chapters SET volume_id = $1 WHERE id = $2", ["vol-1", first.id]);
    const result = await buildNovelAiRequest({
      ...base,
      scope: "all",
      currentNovelId: null,
      currentChapterId: null,
    });
    expect(text(result)).toContain("第一卷 雨季 > 第1章");
  });

  it("degrades to summaries and retrieval when the material exceeds the model limit", async () => {
    const rain = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(rain.id);
    await chapterService.saveChapterContent(rain.id, first!.id, `开篇。${"雨".repeat(3000)}`);
    const ids = [first!.id];
    for (let i = 0; i < 9; i++) {
      const chapter = await chapterService.createChapter(rain.id);
      const body =
        i === 7 ? `周默在码头等着。${"雾".repeat(3000)}` : `第${i + 2}章。${"风".repeat(3000)}`;
      await chapterService.saveChapterContent(rain.id, chapter.id, body);
      ids.push(chapter.id);
    }
    const hero = await infoService.addCharacter(rain.id);
    await infoService.updateCharacter(hero, "name", "周默");
    await db.execute("UPDATE novel_chapters SET summary = '摘要', summary_stale = 0");

    const result = await buildNovelAiRequest({
      ...base,
      question: "周默最后去了哪里？",
      scope: "all",
      currentNovelId: rain.id,
      currentChapterId: ids[0]!,
      contextLimit: 16000,
    });
    expect(result.fullText).toBe(false);
    expect(result.tokens).toBeLessThanOrEqual(16000);
    expect(result.retrievedChapterIds).toContain(ids[8]);
    expect(result.label).toContain("部分原文");
    expect(result.label).toContain("检索 1 章");
  });

  it("recalls archived dialogue", async () => {
    await seed();
    await insertChatMessage({
      id: "old-1",
      role: "user",
      content: "记住：那封信是周默写的。",
      status: "done",
      provider: null,
      model: null,
      novelId: null,
      chapterId: null,
      archived: true,
      createdAt: "2026-11-01T00:00:00.000Z",
    });
    const result = await buildNovelAiRequest({
      ...base,
      question: "我之前说过那封信是谁写的？",
      scope: "all",
      currentNovelId: null,
      currentChapterId: null,
    });
    expect(text(result)).toContain("那封信是周默写的");
    expect(result.recalledMessages).toBe(1);
  });
});
