import { describe, expect, it } from "vitest";
import { parseProfileUpdate, QUICK_ACTIONS } from "./aiPrompt";
import { overallFromComponents, parseBandScores, SCORE_LINE_EXAMPLE } from "./bandScores";
import { essayLabel } from "./essayLabel";
import { computeUserLines, ensureUserLines, USER_LINES_HEADING } from "./userLines";
import { countEnglishWords, wordGoal } from "./wordCount";

describe("English word count (§16.1)", () => {
  it("counts whitespace-separated words; hyphenated words count once", () => {
    expect(countEnglishWords("")).toBe(0);
    expect(countEnglishWords("  It is a well-known fact.\n\nSecond  line ")).toBe(7);
    expect(countEnglishWords("state-of-the-art")).toBe(1);
  });

  it("does not count stray punctuation or dashes as words", () => {
    expect(countEnglishWords("First — second - third ...")).toBe(3);
    expect(countEnglishWords("In 2026, 45% rose")).toBe(4);
  });

  it("reports how many words are still needed for Task 1 / Task 2", () => {
    expect(wordGoal("task1", 120)).toEqual({ min: 150, remaining: 30, reached: false });
    expect(wordGoal("task1", 150)).toEqual({ min: 150, remaining: 0, reached: true });
    expect(wordGoal("task2", 249)).toMatchObject({ min: 250, remaining: 1, reached: false });
  });
});

describe("band score parsing", () => {
  it("reads the last 【评分】 line", () => {
    const reply = `总体评价……\n${SCORE_LINE_EXAMPLE.replace("6.5；TR", "5；TR")}\n修改后再来\n【评分】总分=6.5；TR=6；CC=6.5；LR=7；GRA=5.5`;
    expect(parseBandScores(reply)).toEqual({
      overall: 6.5,
      taskResponse: 6,
      coherenceCohesion: 6.5,
      lexicalResource: 7,
      grammaticalRange: 5.5,
    });
  });

  it("accepts full-width colons, TA for Task 1, and rounds to the nearest half band", () => {
    expect(parseBandScores("【评分】总分：6.4；TA：6；CC: 6.5；LR：6；GRA：6")).toEqual({
      overall: 6.5,
      taskResponse: 6,
      coherenceCohesion: 6.5,
      lexicalResource: 6,
      grammaticalRange: 6,
    });
  });

  it("computes the overall band from the four criteria when it is missing", () => {
    expect(parseBandScores("【评分】TR=6；CC=6.5；LR=6；GRA=6.5")?.overall).toBe(6.5);
    expect(overallFromComponents([6, 6, 6, 6.5])).toBe(6);
    expect(overallFromComponents([6.5, 6.5, 7, 7])).toBe(7);
  });

  it("falls back to 「预估总分」 when the score line is missing", () => {
    expect(parseBandScores("3. 预估总分：6.0（仅供参考，非官方评分）")).toEqual({
      overall: 6,
      taskResponse: null,
      coherenceCohesion: null,
      lexicalResource: null,
      grammaticalRange: null,
    });
  });

  it("records nothing when there is no valid score", () => {
    expect(parseBandScores("这篇作文还不错。")).toBeNull();
    expect(parseBandScores("【评分】总分=11；TR=12")).toBeNull();
  });
});

describe("quick actions", () => {
  it("has the five buttons from §7.3; only full review and band estimate are scored", () => {
    expect(QUICK_ACTIONS.map((a) => a.label)).toEqual([
      "全面批改",
      "语法纠错",
      "词汇升级",
      "高分改写",
      "评估分数",
    ]);
    expect(QUICK_ACTIONS.filter((a) => a.scored).map((a) => a.id)).toEqual(["review", "score"]);
    const review = QUICK_ACTIONS[0]!.instructions;
    for (const part of [
      "总体评价",
      "四项评分参考",
      "预估总分",
      "逐句错误列表",
      "进阶建议",
      "【评分】",
    ]) {
      expect(review).toContain(part);
    }
  });
});

describe("profile update parsing", () => {
  it("returns the new profile and summary", () => {
    expect(
      parseProfileUpdate(
        "<summary>冠词错误累计 3 次</summary>\n<profile>\n【反复出现的错误】\n- 冠词｜3 次\n</profile>",
      ),
    ).toEqual({ summary: "冠词错误累计 3 次", profile: "【反复出现的错误】\n- 冠词｜3 次" });
  });

  it("does not update when AI says nothing changed or returns no profile", () => {
    expect(parseProfileUpdate("<summary>无变化</summary>").profile).toBeNull();
    expect(parseProfileUpdate("<summary>无变化</summary><profile>x</profile>").profile).toBeNull();
    expect(parseProfileUpdate("随便说点什么").profile).toBeNull();
  });
});

describe("user-written profile lines", () => {
  it("tracks lines I add and drops ones I delete", () => {
    const lines = computeUserLines("A\nB", [], "A\nB\n我的目标是 7 分");
    expect(lines).toEqual(["我的目标是 7 分"]);
    expect(computeUserLines("A\n我的目标是 7 分", lines, "A")).toEqual([]);
  });

  it("puts back lines that an AI update left out", () => {
    const ensured = ensureUserLines("新档案", ["不要太客气"]);
    expect(ensured.content).toBe(`新档案\n\n${USER_LINES_HEADING}\n不要太客气`);
    expect(ensured.restored).toEqual(["不要太客气"]);
    expect(ensureUserLines("新档案\n不要太客气", ["不要太客气"]).restored).toEqual([]);
  });
});

describe("essay label", () => {
  it("uses the title, else a topic summary, else 未命名作文", () => {
    expect(essayLabel({ title: " 城市化 ", topic: "x" })).toBe("城市化");
    expect(essayLabel({ title: "", topic: "Some people   think\nthat" })).toBe(
      "Some people think that",
    );
    expect(essayLabel({ title: "", topic: "a".repeat(50) })).toBe(`${"a".repeat(40)}…`);
    expect(essayLabel({ title: "", topic: "  " })).toBe("未命名作文");
  });
});
