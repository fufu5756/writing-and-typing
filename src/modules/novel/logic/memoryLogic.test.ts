import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../../shared/utils/tokenEstimate";
import { parseExtractedNotes } from "./aiPrompt";
import { computeUserLines, ensureUserLines, USER_LINES_HEADING } from "./coreMemory";
import { shouldCompact, splitRounds } from "./memoryService";
import { buildPositionSnapshot, CURSOR_MARK, insertCursorMark, paragraphIndexAt } from "./position";
import { extractSearchTerms, hasRecallCue, rankDocuments } from "./retrieval";
import type { NovelChatRecord } from "../types";

describe("position snapshot (§5.5.2a)", () => {
  const content = "第一段。\n\n第二段，她靠在铁门边。\n第三段。";

  it("counts paragraphs by non-empty lines", () => {
    expect(paragraphIndexAt(content, 0)).toBe(1);
    expect(paragraphIndexAt(content, content.indexOf("她"))).toBe(2);
    expect(paragraphIndexAt(content, content.length)).toBe(3);
    expect(paragraphIndexAt("", 0)).toBe(1);
  });

  it("builds the location line, nearby text with the cursor mark and focus label", () => {
    const at = content.indexOf("铁门");
    const snap = buildPositionSnapshot({
      novelTitle: "长夜",
      volumeTitle: "第二卷",
      chapterIndex: 6,
      chapterTitle: "旧码头",
      content,
      anchor: at,
      head: at,
    });
    expect(snap.text).toContain("《长夜》 > 第二卷 > 第7章「旧码头」 > 第 2 段");
    expect(snap.text).toContain(`她靠在${CURSOR_MARK}铁门边`);
    expect(snap.text).not.toContain("【作者选中的文字】");
    expect(snap.focusLabel).toBe("AI 当前关注：第7章「旧码头」 · 第2段 · 光标处");
    expect(snap.nearbyFrom).toBe(0);
    expect(snap.nearbyTo).toBe(content.length);
  });

  it("limits nearby text to 800 characters before and 300 after", () => {
    const long = `${"前".repeat(1000)}${"后".repeat(1000)}`;
    const snap = buildPositionSnapshot({
      novelTitle: "长夜",
      volumeTitle: null,
      chapterIndex: 0,
      chapterTitle: "雨",
      content: long,
      anchor: 1000,
      head: 1000,
    });
    expect(snap.nearbyFrom).toBe(200);
    expect(snap.nearbyTo).toBe(1300);
    expect(snap.text).toContain(`……${"前".repeat(800)}${CURSOR_MARK}${"后".repeat(300)}……`);
  });

  it("adds the selected text and counts its characters", () => {
    const from = content.indexOf("她");
    const to = content.indexOf("。", from);
    const snap = buildPositionSnapshot({
      novelTitle: "长夜",
      volumeTitle: null,
      chapterIndex: 2,
      chapterTitle: "雨夜",
      content,
      anchor: to,
      head: from,
    });
    expect(snap.text).toContain("【作者选中的文字】\n她靠在铁门边\n【选中结束】");
    expect(snap.focusLabel).toBe("AI 当前关注：第3章「雨夜」 · 已选中 6 字");
    expect(snap.cursorOffset).toBe(to);
  });

  it("inserts the cursor mark into the full text", () => {
    expect(insertCursorMark("ab", 1)).toBe(`a${CURSOR_MARK}b`);
    expect(insertCursorMark("ab", 99)).toBe(`ab${CURSOR_MARK}`);
    expect(insertCursorMark("", 0)).toContain(CURSOR_MARK);
  });
});

describe("Chinese retrieval", () => {
  const chapters = [
    { id: "c1", text: "清晨，城里下着雨。码头边没有人。" },
    { id: "c2", text: "林雨推开铁门，看见那封信躺在桌上。" },
    { id: "c3", text: "雨停了，街上的人多了起来。" },
  ];

  it("finds the chapter by a two-character name (FTS5 trigram would miss it)", () => {
    const terms = extractSearchTerms({
      question: "林雨后来怎么样了？",
      entities: ["林雨", "雨城"],
    });
    const ranked = rankDocuments(chapters, (c) => c.text, terms);
    expect(ranked[0]?.item.id).toBe("c2");
    expect(ranked[0]?.matched).toContain("林雨");
  });

  it("uses bigrams for plain words and ignores function words", () => {
    const terms = extractSearchTerms({ question: "那封信是谁写的？", entities: [] });
    expect(terms.map((t) => t.text)).toContain("封信");
    expect(terms.map((t) => t.text)).not.toContain("是谁");
    const ranked = rankDocuments(chapters, (c) => c.text, terms, 0.5);
    expect(ranked[0]?.item.id).toBe("c2");
  });

  it("keeps content words built from verbs and locatives (续写, 下雨, 雨中)", () => {
    const terms = extractSearchTerms({
      question: "我之前说过要续写什么吗？下雨那段，雨中的码头",
      entities: [],
    }).map((t) => t.text);
    expect(terms).toEqual(expect.arrayContaining(["续写", "下雨", "雨中", "码头"]));
    expect(terms).not.toContain("说过");
    expect(terms).not.toContain("什么");
    const archived = [
      { id: "m1", text: "帮我续写一句" },
      { id: "m2", text: "林雨是谁？" },
    ];
    const ranked = rankDocuments(
      archived,
      (m) => m.text,
      extractSearchTerms({ question: "我之前说过要续写什么吗", entities: [] }),
      0.5,
    );
    expect(ranked.map((r) => r.item.id)).toEqual(["m1"]);
  });

  it("detects recall questions", () => {
    expect(hasRecallCue("我之前跟你说过的那个伏笔")).toBe(true);
    expect(hasRecallCue("续写下一段")).toBe(false);
  });
});

describe("core memory user lines", () => {
  it("tracks lines the author wrote and drops the ones they deleted", () => {
    const first = computeUserLines("AI 写的一行", [], "AI 写的一行\n林雨不会游泳");
    expect(first).toEqual(["林雨不会游泳"]);
    const second = computeUserLines("AI 写的一行\n林雨不会游泳", first, "AI 写的一行\n新的要求");
    expect(second).toEqual(["新的要求"]);
  });

  it("puts back lines that a compaction dropped", () => {
    const result = ensureUserLines("新的记忆", ["林雨不会游泳"]);
    expect(result.content).toBe(`新的记忆\n\n${USER_LINES_HEADING}\n林雨不会游泳`);
    expect(result.restored).toEqual(["林雨不会游泳"]);
    expect(ensureUserLines("新的记忆\n林雨不会游泳", ["林雨不会游泳"]).restored).toEqual([]);
  });
});

describe("note extraction parsing", () => {
  it("reads JSON wrapped in prose or code fences", () => {
    expect(
      parseExtractedNotes(
        '好的：\n```json\n{"notes":[{"content":"第20章回收那封信","quote":"这里埋个伏笔","novel":"长夜","chapter":""}]}\n```',
      ),
    ).toEqual([{ content: "第20章回收那封信", quote: "这里埋个伏笔", novel: "长夜", chapter: "" }]);
    expect(parseExtractedNotes('{"notes":[]}')).toEqual([]);
    expect(parseExtractedNotes("没有")).toEqual([]);
    expect(parseExtractedNotes('{"notes":[{"content":""}]}')).toEqual([]);
  });
});

describe("compaction trigger", () => {
  const base = {
    rounds: 5,
    maxRounds: 20,
    fullRequestTokens: 1000,
    contextLimit: 64000,
    threshold: 0.6,
    olderTokens: 3000,
    minOlderTokens: 2000,
  };

  it("compacts after more than 20 rounds", () => {
    expect(shouldCompact({ ...base, rounds: 21 })).toBe(true);
    expect(shouldCompact({ ...base, rounds: 20 })).toBe(false);
  });

  it("compacts when the full request passes limit × threshold and old dialogue is worth compacting", () => {
    expect(shouldCompact({ ...base, fullRequestTokens: 40000 })).toBe(true);
    expect(shouldCompact({ ...base, fullRequestTokens: 40000, olderTokens: 500 })).toBe(false);
    expect(shouldCompact({ ...base, fullRequestTokens: 38000 })).toBe(false);
  });

  it("splits records into rounds starting at the author's message", () => {
    const record = (id: string, role: "user" | "assistant") =>
      ({ id, role, content: id }) as NovelChatRecord;
    const rounds = splitRounds([
      record("u1", "user"),
      record("a1", "assistant"),
      record("u2", "user"),
      record("u3", "user"),
      record("a3", "assistant"),
    ]);
    expect(rounds.map((r) => r.map((m) => m.id))).toEqual([["u1", "a1"], ["u2"], ["u3", "a3"]]);
  });
});

describe("token estimate", () => {
  it("counts Chinese punctuation like Chinese characters", () => {
    expect(estimateTokens("，。！？")).toBe(estimateTokens("一二三四"));
  });
});
