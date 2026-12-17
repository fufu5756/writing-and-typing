import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import * as chapterService from "./chapterService";
import { dueNotesByChapter } from "./foreshadowing";
import { addAuthorNote, listAuthorNotes, updateAuthorNote } from "./memoryService";
import * as novelService from "./novelService";

beforeEach(async () => {
  await useFreshTestDatabase();
});

afterEach(() => setDatabaseForTests(null));

async function due() {
  const notes = await listAuthorNotes();
  const chapters = await chapterService.listChapters(notes[0]!.novelId!);
  return {
    map: dueNotesByChapter(
      notes,
      chapters.map((c) => c.id),
    ),
    chapters,
  };
}

describe("foreshadowing due reminders (§5.5.3 item 9)", () => {
  it("follows the bound chapter through inserts and reordering, and drops it once deleted", async () => {
    const novel = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(novel.id);
    const second = await chapterService.createChapter(novel.id);
    const note = await addAuthorNote({
      novelId: novel.id,
      chapterId: first!.id,
      content: "让林雨发现那封信",
      originalQuote: "",
      status: "open",
      targetChapterId: second.id,
    });
    expect((await listAuthorNotes())[0]!.targetChapterId).toBe(second.id);

    const inserted = await chapterService.createChapter(novel.id);
    await chapterService.reorderChapters([inserted.id, second.id, first!.id]);
    let { map } = await due();
    expect([...map.keys()]).toEqual([second.id]);
    expect(map.get(second.id)!.map((n) => n.id)).toEqual([note.id]);

    await updateAuthorNote(note.id, { status: "resolved" });
    expect((await due()).map.size).toBe(0);
    await updateAuthorNote(note.id, { status: "open" });

    await chapterService.deleteChapter(second.id);
    ({ map } = await due());
    expect(map.size).toBe(0);
    // 清单里仍保留章节 id，界面据此标出「计划回收的章节已删除」
    expect((await listAuthorNotes())[0]!.targetChapterId).toBe(second.id);
  });

  it("editing a note can clear the planned chapter", async () => {
    const novel = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(novel.id);
    const note = await addAuthorNote({
      novelId: novel.id,
      chapterId: null,
      content: "伏笔",
      originalQuote: "",
      status: "open",
      targetChapterId: first!.id,
    });
    await updateAuthorNote(note.id, { content: "改过的伏笔" });
    expect((await listAuthorNotes())[0]!.targetChapterId).toBe(first!.id);
    await updateAuthorNote(note.id, { targetChapterId: null });
    expect((await listAuthorNotes())[0]!.targetChapterId).toBeNull();
  });
});
