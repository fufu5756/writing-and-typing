import { describe, expect, it } from "vitest";
import { shouldClearReferencedChapter } from "./referenceClose";

describe("shouldClearReferencedChapter", () => {
  it("clears when the referenced chapter is deleted", () => {
    expect(shouldClearReferencedChapter("c2", { deletedChapterId: "c2" })).toBe(true);
    expect(shouldClearReferencedChapter("c2", { deletedChapterId: "c1" })).toBe(false);
  });

  it("clears when the main editor opens the same chapter", () => {
    expect(shouldClearReferencedChapter("c2", { openedChapterId: "c2" })).toBe(true);
    expect(shouldClearReferencedChapter("c2", { openedChapterId: "c1" })).toBe(false);
  });

  it("clears when the referenced chapter is no longer in the book", () => {
    expect(shouldClearReferencedChapter("c2", { liveChapterIds: ["c1", "c3"] })).toBe(true);
    expect(shouldClearReferencedChapter("c2", { liveChapterIds: ["c1", "c2"] })).toBe(false);
  });

  it("leaves a character reference alone", () => {
    expect(
      shouldClearReferencedChapter(null, {
        deletedChapterId: "c2",
        openedChapterId: "c2",
        liveChapterIds: [],
      }),
    ).toBe(false);
  });
});
