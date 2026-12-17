import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { restoreEnglishEntry } from "../modules/english";
import { addPage } from "../modules/english/logic/freePracticeService";
import { restoreIeltsEntry } from "../modules/ielts";
import { createEssay, getEssay } from "../modules/ielts/logic/essayService";
import { restoreNovelEntry } from "../modules/novel";
import * as chapterService from "../modules/novel/logic/chapterService";
import * as novelService from "../modules/novel/logic/novelService";
import * as revisionService from "../modules/novel/logic/revisionService";
import { setDatabaseForTests } from "../shared/db/client";
import { useFreshTestDatabase } from "../shared/db/testing";
import type { RecoveryEntry } from "../shared/recovery/recoveryJournal";

const FUTURE = "2999-01-01T00:00:00.000Z";
const PAST = "2000-01-01T00:00:00.000Z";

function entry(partial: Partial<RecoveryEntry>): RecoveryEntry {
  return {
    key: "k",
    module: "novel",
    kind: "chapter",
    targetId: "",
    content: "",
    editedAt: FUTURE,
    ...partial,
  };
}

beforeEach(async () => {
  await useFreshTestDatabase();
});

afterEach(() => setDatabaseForTests(null));

describe("startup recovery per module (§16.2.7)", () => {
  it("restores an unsaved chapter and keeps the database version as a snapshot", async () => {
    const novel = await novelService.createNovel("雨城");
    const [chapter] = await chapterService.listChapters(novel.id);
    await chapterService.saveChapterContent(novel.id, chapter!.id, "已保存的部分");

    const outcome = await restoreNovelEntry(
      entry({ targetId: chapter!.id, content: "已保存的部分，以及崩溃前刚写的一句" }),
    );

    expect(outcome).toEqual({ status: "restored", label: "《雨城》第一章" });
    expect(await chapterService.loadChapterContent(chapter!.id)).toBe(
      "已保存的部分，以及崩溃前刚写的一句",
    );
    const revisions = await revisionService.listRevisions(chapter!.id);
    expect(revisions.map((r) => r.reason)).toEqual(["before_restore"]);
  });

  it("skips records the database already contains or that are older than the last save", async () => {
    const novel = await novelService.createNovel("雨城");
    const [chapter] = await chapterService.listChapters(novel.id);
    await chapterService.saveChapterContent(novel.id, chapter!.id, "最新");
    expect(await restoreNovelEntry(entry({ targetId: chapter!.id, content: "最新" }))).toEqual({
      status: "skipped",
    });
    expect(
      await restoreNovelEntry(entry({ targetId: chapter!.id, content: "更旧", editedAt: PAST })),
    ).toEqual({ status: "skipped" });
    expect(await restoreNovelEntry(entry({ targetId: "missing", content: "x" }))).toEqual({
      status: "skipped",
    });
    expect(await chapterService.loadChapterContent(chapter!.id)).toBe("最新");
  });

  it("restores essay text and topic, and a ruled-notebook page", async () => {
    const essay = await createEssay("task2", "");
    expect(
      await restoreIeltsEntry(
        entry({ module: "ielts", kind: "content", targetId: essay.id, content: "My essay." }),
      ),
    ).toMatchObject({ status: "restored" });
    await restoreIeltsEntry(
      entry({ module: "ielts", kind: "topic", targetId: essay.id, content: "Some topic" }),
    );
    const saved = await getEssay(essay.id);
    expect(saved?.content).toBe("My essay.");
    expect(saved?.topic).toBe("Some topic");

    const page = await addPage();
    expect(
      await restoreEnglishEntry(
        entry({ module: "english", kind: "page", targetId: page.id, content: "hello" }),
      ),
    ).toEqual({ status: "restored", label: "横线本第 1 页" });
  });
});
