import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEssay, deleteEssay } from "../modules/ielts/logic/essayService";
import * as chapterService from "../modules/novel/logic/chapterService";
import * as novelService from "../modules/novel/logic/novelService";
import { setDatabaseForTests } from "../shared/db/client";
import { useFreshTestDatabase } from "../shared/db/testing";
import {
  flushLastWriting,
  loadLastWritingFor,
  parseLastWriting,
  rememberLastWriting,
  resetLastWritingForTests,
} from "../shared/resume/lastWriting";
import { loadResumeEntry } from "./resume";

beforeEach(async () => {
  resetLastWritingForTests();
  await useFreshTestDatabase();
});

afterEach(() => {
  resetLastWritingForTests();
  setDatabaseForTests(null);
});

describe("home 继续上次写作 (§4)", () => {
  it("shows nothing when nothing has been opened yet", async () => {
    expect(await loadResumeEntry()).toBeNull();
  });

  it("links to the last chapter with its position, and hides once the chapter is deleted", async () => {
    const novel = await novelService.createNovel("雨城");
    const [chapter] = await chapterService.listChapters(novel.id);
    rememberLastWriting({
      module: "novel",
      targetId: chapter!.id,
      parentId: novel.id,
      cursor: 12,
      scrollTop: 340,
    });
    await flushLastWriting();

    const entry = await loadResumeEntry();
    expect(entry).toEqual({
      title: "《雨城》",
      detail: "第一章",
      path: `/novel/${novel.id}?chapter=${chapter!.id}&resume=1`,
    });
    expect(await loadLastWritingFor("novel", chapter!.id)).toMatchObject({
      cursor: 12,
      scrollTop: 340,
    });
    expect(await loadLastWritingFor("novel", "other")).toBeNull();

    await chapterService.createChapter(novel.id);
    await chapterService.deleteChapter(chapter!.id);
    expect(await loadResumeEntry()).toBeNull();
  });

  it("the later of novel and essay wins, and a recycled essay hides the card", async () => {
    const novel = await novelService.createNovel("雨城");
    const [chapter] = await chapterService.listChapters(novel.id);
    const essay = await createEssay("task2", "Some people think…");
    rememberLastWriting({
      module: "novel",
      targetId: chapter!.id,
      parentId: novel.id,
      cursor: 0,
      scrollTop: 0,
    });
    rememberLastWriting({
      module: "ielts",
      targetId: essay.id,
      parentId: "",
      cursor: 3,
      scrollTop: 0,
    });
    await flushLastWriting();

    expect((await loadResumeEntry())?.path).toBe(`/ielts/essays/${essay.id}?resume=1`);
    await deleteEssay(essay.id);
    expect(await loadResumeEntry()).toBeNull();
  });

  it("ignores damaged records", () => {
    expect(parseLastWriting("not json")).toBeNull();
    expect(parseLastWriting('{"module":1}')).toBeNull();
    expect(parseLastWriting('{"module":"novel","targetId":"a"}')).toMatchObject({
      cursor: 0,
      scrollTop: 0,
      parentId: "",
    });
  });

  it("keeps the top-of-window text position used to restore the novel editor's scroll", () => {
    const record = parseLastWriting(
      '{"module":"novel","targetId":"a","cursor":5,"scrollTop":900,"topPos":420,"topOffset":7}',
    );
    expect(record).toMatchObject({ topPos: 420, topOffset: 7 });
    expect(parseLastWriting('{"module":"novel","targetId":"a"}')).not.toHaveProperty("topPos");
  });
});
