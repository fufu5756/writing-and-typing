import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../../shared/utils/tokenEstimate";
import type { AiContextNovel } from "./aiContext";
import { character, novel } from "./aiTestFixtures";
import { assembleNovelRequest, type AssemblyInput } from "./contextAssembly";
import { CURSOR_MARK } from "./position";

function chapters(prefix: string, count: number, size: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i + 1}`,
    title: `${prefix}章${i + 1}`,
    volumeId: null,
    content: `${prefix}第${i + 1}章开头。${"雨".repeat(size)}`,
    summary: `${prefix}第${i + 1}章摘要`,
  }));
}

const current: AiContextNovel = {
  novel: novel("n1", "长夜"),
  characters: [character("林雨"), character("周默")],
  settingEntries: [],
  volumes: [],
  chapters: chapters("夜", 10, 1500),
};
// 第 8 章写到了周默，用于检索
current.chapters[7]!.content = `周默在旧码头等了一夜。${"雾".repeat(1500)}`;

const other: AiContextNovel = {
  novel: novel("n2", "白昼"),
  characters: [],
  settingEntries: [],
  volumes: [],
  chapters: chapters("昼", 3, 1500),
};

function input(extra: Partial<AssemblyInput> = {}): AssemblyInput {
  return {
    systemPrompt: "系统提示词",
    coreMemory: "核心：林雨怕水",
    notes: [],
    novels: [current, other],
    currentNovelId: "n1",
    currentChapterId: "夜3",
    cursor: null,
    history: [],
    archived: [],
    question: "继续写",
    budget: 1_000_000,
    onlyCurrentNovel: false,
    ...extra,
  };
}

function allText(result: ReturnType<typeof assembleNovelRequest>): string {
  return result.messages.map((m) => m.content).join("\n");
}

describe("assembleNovelRequest (§5.5.3)", () => {
  it("sends everything as full text when it fits, in the planned order", () => {
    const result = assembleNovelRequest(
      input({
        cursor: { anchor: 5, head: 5 },
        history: [
          { role: "user", content: "上一轮问题" },
          { role: "assistant", content: "上一轮回答" },
        ],
      }),
    );
    expect(result.fullText).toBe(true);
    expect(result.label).toBe("全文原文");
    expect(result.messages.map((m) => m.role)).toEqual([
      "system",
      "system",
      "system",
      "user",
      "assistant",
      "user",
    ]);
    const context = result.messages[1]!.content;
    const order = [
      "【核心记忆】",
      "【作者交代事项清单】",
      "【作者的小说资料】",
      "【章节摘要索引】",
      "【正文原文】",
    ];
    const positions = order.map((marker) => context.indexOf(marker));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(context).toContain("昼第3章开头");
    expect(context).toContain(CURSOR_MARK);
    expect(result.messages[2]!.content).toContain("【作者当前位置】");
    expect(result.messages.at(-1)!.content).toBe("继续写");
    expect(result.includedChapters).toBe(13);
  });

  it("degrades within the budget: keeps the current chapter, nearby chapters and retrieved ones", () => {
    const full = assembleNovelRequest(input({ question: "周默后来去哪了？" }));
    const budget = Math.floor(full.fullTokens * 0.6);
    const result = assembleNovelRequest(input({ question: "周默后来去哪了？", budget }));
    expect(result.fullText).toBe(false);
    expect(result.tokens).toBeLessThanOrEqual(budget);
    const text = allText(result);
    // 当前章节和前后两章
    for (const id of ["夜1", "夜2", "夜3", "夜4", "夜5"])
      expect(text).toContain(`${id.slice(1)}章开头`);
    // 检索到第 8 章（两个字的人名）
    expect(result.retrievedChapterIds).toContain("夜8");
    expect(text).toContain("【检索到的相关章节】");
    expect(text).toContain("命中：周默");
    // 所有章节仍有摘要
    expect(text).toContain("昼第3章摘要");
    expect(text).toContain("夜第10章摘要");
    expect(result.label).toMatch(/部分原文|当前小说全文/);
    expect(result.label).toContain("检索 1 章");
  });

  it("labels 「当前小说全文 + 其他小说摘要」 when only the other novels are left out", () => {
    const withoutOthers = assembleNovelRequest(input({ novels: [current] }));
    const budget = withoutOthers.fullTokens + 200;
    const result = assembleNovelRequest(input({ budget }));
    expect(result.fullText).toBe(false);
    expect(result.label.startsWith("当前小说全文 + 其他小说摘要")).toBe(true);
  });

  it("drops the oldest dialogue from the request when space is short", () => {
    const history = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `第${i}条${"话".repeat(600)}`,
    }));
    const full = assembleNovelRequest(input({ history }));
    const result = assembleNovelRequest(
      input({ history, budget: Math.floor(full.fullTokens * 0.5) }),
    );
    expect(result.droppedHistory).toBeGreaterThan(0);
    const sentHistory = result.messages.filter((m, i) => i > 1 && m.role !== "system").slice(0, -1);
    expect(sentHistory[0]!.role).toBe("user");
    expect(sentHistory.at(-1)!.content).toContain("第19条");
    expect(result.label).toContain(`较早 ${result.droppedHistory} 条对话未发送`);
  });

  it("recalls archived dialogue when asked about something said before", () => {
    const result = assembleNovelRequest(
      input({
        question: "我之前跟你说过周默的那个伏笔是什么？",
        archived: [
          {
            id: "m1",
            role: "user",
            content: "周默其实是林雨的哥哥，先别揭晓。",
            createdAt: "2026-11-01T00:00:00Z",
          },
          { id: "m2", role: "user", content: "今天天气不错。", createdAt: "2026-11-02T00:00:00Z" },
        ],
      }),
    );
    const context = result.messages[1]!.content;
    expect(context).toContain("【回查到的旧对话片段】");
    expect(context).toContain("周默其实是林雨的哥哥");
    expect(context).not.toContain("今天天气不错");
    expect(result.recalledMessages).toBe(1);
  });

  it("keeps the fixed layers even with a tiny budget", () => {
    const result = assembleNovelRequest(input({ budget: 100, cursor: { anchor: 0, head: 0 } }));
    const text = allText(result);
    expect(text).toContain("核心：林雨怕水");
    expect(text).toContain("【章节摘要索引】");
    expect(text).toContain("夜第3章开头");
    expect(text).toContain("【作者当前位置】");
    expect(result.includedChapters).toBe(1);
    expect(estimateTokens(text)).toBeGreaterThan(100);
  });
});
