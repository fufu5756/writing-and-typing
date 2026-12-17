import { describe, expect, it } from "vitest";
import type { AuthorNote } from "../types";
import {
  CURRENT_MARK,
  EMPTY_CHAPTER_TEXT,
  formatAuthorNotes,
  formatChapterText,
  formatCoreMemory,
  formatNovelInfoBlock,
  formatSummaryIndex,
  type AiContextNovel,
} from "./aiContext";
import { character, novel, setting } from "./aiTestFixtures";
import { CURSOR_MARK } from "./position";

const longNight: AiContextNovel = {
  novel: novel("n1", "长夜", { synopsis: "一座雨城的故事。", coverFile: "cover-n1.png" }),
  characters: [character("林雨", { role: "主角", personality: "沉默\n固执" })],
  settingEntries: [setting("雨城", "常年下雨的城市。")],
  volumes: [{ id: "v1", title: "第一卷 雨季" }],
  chapters: [
    {
      id: "c1",
      title: "初雨",
      volumeId: "v1",
      content: "雨下了一夜。",
      summary: "林雨在雨夜出门。",
    },
    { id: "c2", title: "空白", volumeId: "v1", content: "  " },
    {
      id: "c3",
      title: "旧码头",
      volumeId: null,
      content: "码头。",
      summary: "旧摘要",
      summaryStale: true,
    },
  ],
};

const daylight: AiContextNovel = {
  novel: novel("n2", "白昼"),
  characters: [],
  settingEntries: [],
  volumes: [],
  chapters: [{ id: "d1", title: "日出", volumeId: null, content: "天亮了。" }],
};

describe("formatNovelInfoBlock", () => {
  it("includes title, cover, synopsis, characters, settings and table of contents, but no chapter text", () => {
    const text = formatNovelInfoBlock({
      novels: [daylight, longNight],
      currentNovelId: null,
      currentChapterId: null,
    });
    expect(text).toContain("共 2 本");
    expect(text).toContain("作者当前没有打开任何小说");
    expect(text).toContain("封面：已设置（文件名 cover-n1.png）");
    expect(text).toContain("封面：未设置");
    expect(text).toContain("简介：一座雨城的故事。");
    expect(text).toContain("简介：（未填写）");
    expect(text).toContain("身份 / 角色：主角");
    expect(text).toContain("性格：沉默\n   固执");
    expect(text).not.toContain("外貌：");
    expect(text).toContain("1. 雨城\n   常年下雨的城市。");
    expect(text).toContain("人物：暂无");
    expect(text).toContain("【第一卷 雨季】");
    expect(text).toMatch(/1\. 第1章「初雨」（\d+ 字）/);
    expect(text).not.toContain("雨下了一夜。");
    expect(text).not.toContain(CURRENT_MARK);
  });

  it("marks the current novel and chapter", () => {
    const text = formatNovelInfoBlock({
      novels: [longNight, daylight],
      currentNovelId: "n1",
      currentChapterId: "c2",
    });
    expect(text).toContain("作者当前正在编辑：《长夜》 > 第2章「空白」");
    expect(text).toContain(`小说 1：《长夜》${CURRENT_MARK}`);
    expect(text).toContain(`2. 第2章「空白」（0 字） ${CURRENT_MARK}`);
    expect(text).not.toContain(`《白昼》${CURRENT_MARK}`);
  });

  it("handles no novels", () => {
    expect(
      formatNovelInfoBlock({ novels: [], currentNovelId: null, currentChapterId: null }),
    ).toContain("作者还没有创建任何小说");
  });
});

describe("formatSummaryIndex", () => {
  it("lists every chapter with its summary, missing or stale state", () => {
    const text = formatSummaryIndex([longNight, daylight]);
    expect(text).toContain("第1章「初雨」：林雨在雨夜出门。");
    expect(text).toContain(`第2章「空白」：${EMPTY_CHAPTER_TEXT}`);
    expect(text).toContain("第3章「旧码头」：旧摘要（正文已修改，摘要可能过时）");
    expect(text).toContain("第1章「日出」：（摘要尚未生成）");
  });
});

describe("formatChapterText", () => {
  it("wraps the text with volume and chapter labels and inserts the cursor mark", () => {
    const text = formatChapterText(longNight.chapters[0]!, {
      novelTitle: "长夜",
      volumeTitle: "第一卷 雨季",
      index: 0,
      isCurrent: true,
      cursorOffset: 2,
    });
    expect(text).toBe(
      `【《长夜》 > 第一卷 雨季 > 第1章「初雨」 开始】${CURRENT_MARK}\n雨下${CURSOR_MARK}了一夜。\n【《长夜》 > 第一卷 雨季 > 第1章「初雨」 结束】`,
    );
  });

  it("shows the retrieval reason and a placeholder for empty chapters", () => {
    const text = formatChapterText(longNight.chapters[1]!, {
      novelTitle: "长夜",
      volumeTitle: null,
      index: 1,
      isCurrent: false,
      reason: "命中：林雨",
    });
    expect(text).toContain("第2章「空白」 开始】（命中：林雨）");
    expect(text).toContain(EMPTY_CHAPTER_TEXT);
  });
});

describe("formatAuthorNotes and formatCoreMemory", () => {
  const note: AuthorNote = {
    id: "a1",
    novelId: "n1",
    chapterId: "c1",
    content: "第 20 章让林雨发现那封信",
    originalQuote: "这里埋个伏笔",
    status: "open",
    source: "auto",
    messageId: null,
    targetChapterId: null,
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
  };

  it("lists notes with status, location, quote and date", () => {
    const text = formatAuthorNotes([note, { ...note, id: "a2", status: "resolved" }], {
      novelTitle: (id) => (id === "n1" ? "长夜" : null),
      chapterTitle: (id) => (id === "c1" ? "第1章「初雨」" : null),
    });
    expect(text).toContain("1. 【未回收】（《长夜》「第1章「初雨」」）第 20 章让林雨发现那封信");
    expect(text).toContain("——作者原话：「这里埋个伏笔」");
    expect(text).toContain("2026-12-01");
    expect(text).toContain("2. 【已回收】");
  });

  it("names the planned payoff chapter for open notes only", () => {
    const names = {
      novelTitle: () => null,
      chapterTitle: (id: string | null) => (id === "c20" ? "第20章「信」" : null),
    };
    const due = { ...note, targetChapterId: "c20" };
    expect(formatAuthorNotes([due], names)).toContain("（计划在「第20章「信」」回收）");
    expect(formatAuthorNotes([{ ...due, status: "resolved" }], names)).not.toContain("计划在");
    expect(formatAuthorNotes([{ ...due, targetChapterId: "gone" }], names)).not.toContain("计划在");
  });

  it("says when there is nothing yet", () => {
    expect(formatAuthorNotes([], { novelTitle: () => null, chapterTitle: () => null })).toContain(
      "暂无",
    );
    expect(formatCoreMemory("")).toContain("暂无");
    expect(formatCoreMemory("林雨怕水")).toContain("林雨怕水");
  });
});
