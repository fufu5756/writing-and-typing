import { describe, expect, it } from "vitest";
import { findInBook, findInText, planBookReplace, replaceInText } from "./bookSearch";
import { clampFontSize, DEFAULT_EDITOR_PREFS, parseEditorPrefs } from "./editorPrefs";
import { moveItem, shiftItem } from "./ordering";
import { placeholderCoverColor, placeholderCoverInitial } from "./placeholderCover";
import { selectRevisionsToPrune } from "./revisionPolicy";
import {
  defaultChapterTitle,
  normalizeChapterTitle,
  normalizeNovelTitle,
  toChineseNumber,
} from "./titles";
import { countNovelChars } from "./wordCount";
import { fitWithin, isAcceptedCoverType, isLargeCoverFile } from "./coverService";
import type { ChapterRevisionMeta } from "../types";

describe("countNovelChars", () => {
  it("counts Chinese characters and punctuation, ignoring all whitespace", () => {
    expect(countNovelChars("你好，世界！")).toBe(6);
    expect(countNovelChars("  第一段\n\n\t第二段　")).toBe(6);
    expect(countNovelChars("")).toBe(0);
  });

  it("counts a surrogate-pair character as one", () => {
    expect(countNovelChars("𠮷野家")).toBe(3);
  });

  it("counts latin letters and digits per character", () => {
    expect(countNovelChars("AI 2026")).toBe(6);
  });
});

describe("titles", () => {
  it("falls back to default titles when blank", () => {
    expect(normalizeNovelTitle("   ")).toBe("未命名小说");
    expect(normalizeChapterTitle("")).toBe("未命名章节");
    expect(normalizeNovelTitle("  长夜  ")).toBe("长夜");
  });

  it("formats Chinese chapter numbers", () => {
    expect(toChineseNumber(1)).toBe("一");
    expect(toChineseNumber(10)).toBe("十");
    expect(toChineseNumber(15)).toBe("十五");
    expect(toChineseNumber(20)).toBe("二十");
    expect(toChineseNumber(101)).toBe("一百零一");
    expect(toChineseNumber(110)).toBe("一百一十");
    expect(toChineseNumber(1005)).toBe("一千零五");
    expect(defaultChapterTitle(3)).toBe("第三章");
  });
});

describe("book search and replace", () => {
  const chapters = [
    { id: "c1", title: "第一章", content: "林远走进雨里。林远笑了。" },
    { id: "c2", title: "第二章", content: "没有提到他。" },
    { id: "c3", title: "第三章", content: "a.b A.B a*b" },
  ];

  it("finds literal matches, treating regex symbols literally", () => {
    expect(findInText("a.b A.B a*b", "a.b", { caseSensitive: true })).toEqual([{ from: 0, to: 3 }]);
    expect(findInText("a.b A.B a*b", "a.b", { caseSensitive: false })).toHaveLength(2);
    expect(findInText("aaaa", "aa", { caseSensitive: true })).toHaveLength(2);
    expect(findInText("abc", "", { caseSensitive: true })).toEqual([]);
  });

  it("lists every chapter match with context for jumping", () => {
    const matches = findInBook(chapters, "林远", { caseSensitive: true });
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({ chapterId: "c1", from: 0, match: "林远" });
    expect(matches[1]?.before).toBe("林远走进雨里。");
  });

  it("plans a whole-book replace with exact counts", () => {
    const plan = planBookReplace(chapters, "林远", "沈舟", { caseSensitive: true });
    expect(plan.totalMatches).toBe(2);
    expect(plan.chapters).toEqual([
      { chapterId: "c1", count: 2, newContent: "沈舟走进雨里。沈舟笑了。" },
    ]);
  });

  it("replaces with a replacement containing the query without looping", () => {
    expect(replaceInText("猫猫", "猫", "小猫", { caseSensitive: true })).toEqual({
      text: "小猫小猫",
      count: 2,
    });
  });
});

describe("revision pruning", () => {
  const make = (index: number, reason: ChapterRevisionMeta["reason"]): ChapterRevisionMeta => ({
    id: `r${index}`,
    chapterId: "c1",
    reason,
    wordCount: 0,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
  });

  it("keeps everything at or under the limit", () => {
    expect(selectRevisionsToPrune([make(1, "auto"), make(2, "auto")], 2)).toEqual([]);
  });

  it("removes the oldest non-manual snapshots first and never manual ones", () => {
    const list = [make(1, "manual"), make(2, "auto"), make(3, "before_replace"), make(4, "auto")];
    expect(selectRevisionsToPrune(list, 2)).toEqual(["r2", "r3"]);
  });

  it("keeps all manual snapshots even when they alone exceed the limit", () => {
    const list = [make(1, "manual"), make(2, "manual"), make(3, "manual"), make(4, "auto")];
    expect(selectRevisionsToPrune(list, 2)).toEqual(["r4"]);
  });
});

describe("ordering", () => {
  it("moves an item to the target position", () => {
    expect(moveItem(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveItem(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });

  it("shifts within bounds", () => {
    expect(shiftItem(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(shiftItem(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(shiftItem(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
});

describe("placeholder cover", () => {
  it("uses the first character and a stable colour", () => {
    expect(placeholderCoverInitial("长夜行")).toBe("长");
    expect(placeholderCoverInitial("")).toBe("未");
    expect(placeholderCoverColor("长夜行")).toBe(placeholderCoverColor("长夜行"));
    expect(placeholderCoverColor("长夜行")).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("cover rules", () => {
  it("accepts jpg/png/webp only and flags files over 10MB", () => {
    expect(isAcceptedCoverType("image/png")).toBe(true);
    expect(isAcceptedCoverType("image/gif")).toBe(false);
    expect(isLargeCoverFile(10 * 1024 * 1024 + 1)).toBe(true);
    expect(isLargeCoverFile(1024)).toBe(false);
  });

  it("scales down by the longest edge and never up", () => {
    expect(fitWithin(4000, 3000, 1200)).toEqual({ width: 1200, height: 900 });
    expect(fitWithin(600, 800, 1200)).toEqual({ width: 600, height: 800 });
  });
});

describe("editor prefs", () => {
  it("defaults to eye-care with first-line indent", () => {
    expect(parseEditorPrefs(null)).toEqual(DEFAULT_EDITOR_PREFS);
    expect(DEFAULT_EDITOR_PREFS.theme).toBe("eye-care");
  });

  it("falls back per field on bad data and clamps font size", () => {
    expect(parseEditorPrefs("{bad")).toEqual(DEFAULT_EDITOR_PREFS);
    const prefs = parseEditorPrefs(JSON.stringify({ theme: "neon", font: "kai", fontSize: 99 }));
    expect(prefs).toEqual({ ...DEFAULT_EDITOR_PREFS, font: "kai", fontSize: 28 });
    expect(clampFontSize(3)).toBe(14);
  });
});
