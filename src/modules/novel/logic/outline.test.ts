import { describe, expect, it } from "vitest";
import type { AuthorNote } from "../types";
import { buildBookOutline, notesForBook } from "./outline";

function note(partial: Partial<AuthorNote> & Pick<AuthorNote, "id" | "content">): AuthorNote {
  return {
    novelId: "n1",
    chapterId: null,
    originalQuote: "",
    status: "open",
    source: "manual",
    messageId: null,
    targetChapterId: null,
    createdAt: "t",
    updatedAt: "t",
    ...partial,
  };
}

describe("buildBookOutline", () => {
  it("puts each chapter's title, word count, summary and open foreshadowing on one card", () => {
    const outline = buildBookOutline(
      [
        {
          id: "c1",
          title: "第一章",
          wordCount: 1200,
          summary: "雨夜出门。",
          summaryStale: false,
        },
        {
          id: "c2",
          title: "第二章",
          wordCount: 800,
          summary: "旧摘要",
          summaryStale: true,
        },
      ],
      [
        note({ id: "a1", content: "玉佩还没回收", targetChapterId: "c2" }),
        note({ id: "a2", content: "已经回收", status: "resolved", targetChapterId: "c1" }),
        note({ id: "a3", content: "还没安排回收的章节" }),
        note({ id: "a4", content: "目标章已删除", targetChapterId: "gone" }),
      ],
    );

    expect(outline.cards).toEqual([
      {
        id: "c1",
        title: "第一章",
        wordCount: 1200,
        summary: "雨夜出门。",
        summaryStale: false,
        openNotes: [],
      },
      {
        id: "c2",
        title: "第二章",
        wordCount: 800,
        summary: "旧摘要（正文已改，摘要可能过时）",
        summaryStale: true,
        openNotes: ["玉佩还没回收"],
      },
    ]);
    expect(outline.unboundNotes).toEqual(["还没安排回收的章节", "目标章已删除"]);
  });

  it("marks a missing summary without inventing one", () => {
    const outline = buildBookOutline(
      [{ id: "c1", title: "第一章", wordCount: 0, summary: null, summaryStale: false }],
      [],
    );
    expect(outline.cards[0]?.summary).toBe("（还没有章节摘要）");
  });

  it("keeps this book's notes and drops another book's notes", () => {
    const kept = notesForBook(
      [
        note({ id: "a1", content: "本书", novelId: "n1" }),
        note({ id: "a2", content: "别的书", novelId: "n2" }),
        note({ id: "a3", content: "绑在本章", novelId: null, targetChapterId: "c1" }),
        note({ id: "a4", content: "绑在别的章", novelId: null, targetChapterId: "other" }),
      ],
      "n1",
      ["c1"],
    );
    expect(kept.map((item) => item.content)).toEqual(["本书", "绑在本章"]);
  });
});
