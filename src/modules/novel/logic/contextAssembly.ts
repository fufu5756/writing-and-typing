import type { AiMessage } from "../../../shared/ai/types";
import { estimateTokens } from "../../../shared/utils/tokenEstimate";
import { RECALL_MAX_SNIPPETS } from "../constants";
import type { AuthorNote } from "../types";
import {
  formatAuthorNotes,
  formatChapterText,
  formatCoreMemory,
  formatNovelInfoBlock,
  formatSummaryIndex,
  volumeTitleOf,
  type AiContextChapter,
  type AiContextNovel,
  type NoteNames,
} from "./aiContext";
import { buildPositionSnapshot, type PositionSnapshot } from "./position";
import {
  describeMatch,
  extractSearchTerms,
  hasRecallCue,
  rankDocuments,
  snippetAround,
  type SearchTerm,
} from "./retrieval";

/**
 * §5.5.3 请求组装：按固定顺序拼出 10 层，资料超过预算时按规则降级。
 * 1 系统提示词 → 2 核心记忆 → 3 作者交代事项 → 4 所有小说结构化信息 → 5 章节摘要索引
 * → 6 正文原文（全文或降级）→ 7 检索到的章节和旧对话 → 8 当前位置 → 9 最近对话 → 10 新消息
 */

export interface DialogueMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ArchivedDialogue extends DialogueMessage {
  id: string;
  createdAt: string;
}

export interface AssemblyInput {
  systemPrompt: string;
  coreMemory: string;
  notes: AuthorNote[];
  /** 已按可见范围筛选；当前小说排在最前 */
  novels: AiContextNovel[];
  currentNovelId: string | null;
  currentChapterId: string | null;
  /** 附带当前位置时传入（编辑器失焦前保存的光标/选区） */
  cursor: { anchor: number; head: number } | null;
  /** 未归档的最近对话，按时间先后 */
  history: DialogueMessage[];
  /** 已归档的旧对话，供回查 */
  archived: ArchivedDialogue[];
  /** 本次提问；预览用量时为空 */
  question: string;
  /** 本次请求可用的 token（上下文上限减去回复预留） */
  budget: number;
  onlyCurrentNovel: boolean;
}

export interface AssemblyResult {
  messages: AiMessage[];
  /** 小窗口里显示的「本次 AI 看到的资料」 */
  label: string;
  tokens: number;
  /** 不降级时完整请求的 token，用于判断是否该压缩 */
  fullTokens: number;
  fullText: boolean;
  /** 正文原文已放入的章节 / 全部章节 */
  includedChapters: number;
  totalChapters: number;
  retrievedChapterIds: string[];
  recalledMessages: number;
  /** 预算不够、这次没有发送的较早对话条数（仍在对话记录里） */
  droppedHistory: number;
  position: PositionSnapshot | null;
  /** 本次的章节摘要索引（降级时交给压缩，代替没放入的原文） */
  summaryIndex: string;
}

interface ChapterRef {
  novel: AiContextNovel;
  chapter: AiContextChapter;
  index: number;
  isCurrentNovel: boolean;
  isCurrentChapter: boolean;
}

export const NOTE_NAMES_UNKNOWN: NoteNames = {
  novelTitle: () => null,
  chapterTitle: () => null,
};

export function noteNamesFrom(novels: AiContextNovel[]): NoteNames {
  const novelTitles = new Map(novels.map((n) => [n.novel.id, n.novel.title]));
  const chapterTitles = new Map(
    novels.flatMap((n) => n.chapters.map((c, i) => [c.id, `第${i + 1}章「${c.title}」`] as const)),
  );
  return {
    novelTitle: (id) => (id ? (novelTitles.get(id) ?? null) : null),
    chapterTitle: (id) => (id ? (chapterTitles.get(id) ?? null) : null),
  };
}

function allChapterRefs(input: AssemblyInput): ChapterRef[] {
  return input.novels.flatMap((novel) =>
    novel.chapters.map((chapter, index) => ({
      novel,
      chapter,
      index,
      isCurrentNovel: novel.novel.id === input.currentNovelId,
      isCurrentChapter:
        novel.novel.id === input.currentNovelId && chapter.id === input.currentChapterId,
    })),
  );
}

function entityNames(novels: AiContextNovel[]): string[] {
  return novels.flatMap((n) => [
    n.novel.title,
    ...n.characters.map((c) => c.name),
    ...n.settingEntries.map((s) => s.name),
    ...n.chapters.map((c) => c.title),
  ]);
}

function chapterText(ref: ChapterRef, input: AssemblyInput, reason?: string): string {
  return formatChapterText(ref.chapter, {
    novelTitle: ref.novel.novel.title,
    volumeTitle: volumeTitleOf(ref.novel.volumes, ref.chapter.volumeId),
    index: ref.index,
    isCurrent: ref.isCurrentChapter,
    cursorOffset:
      ref.isCurrentChapter && input.cursor
        ? Math.max(input.cursor.anchor, input.cursor.head)
        : null,
    reason,
  });
}

function positionSnapshot(input: AssemblyInput, refs: ChapterRef[]): PositionSnapshot | null {
  if (!input.cursor) return null;
  const ref = refs.find((r) => r.isCurrentChapter);
  if (!ref) return null;
  return buildPositionSnapshot({
    novelTitle: ref.novel.novel.title,
    volumeTitle: volumeTitleOf(ref.novel.volumes, ref.chapter.volumeId),
    chapterIndex: ref.index,
    chapterTitle: ref.chapter.title,
    content: ref.chapter.content,
    anchor: input.cursor.anchor,
    head: input.cursor.head,
  });
}

/** 一轮 = 作者一条 + AI 回复；从最新往前，装得下多少轮发多少轮 */
function fitHistory(history: DialogueMessage[], budget: number): DialogueMessage[] {
  const kept: DialogueMessage[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const cost = estimateTokens(history[i]!.content);
    if (used + cost > budget) break;
    used += cost;
    kept.unshift(history[i]!);
  }
  // 不以 AI 回复开头，保证每轮完整
  while (kept[0]?.role === "assistant") kept.shift();
  return kept;
}

function recallBlock(
  archived: ArchivedDialogue[],
  terms: SearchTerm[],
  question: string,
  budget: number,
): { text: string; count: number } {
  if (archived.length === 0 || terms.length === 0 || budget <= 0) return { text: "", count: 0 };
  const minScore = hasRecallCue(question) ? 0.5 : 4;
  const ranked = rankDocuments(archived, (m) => m.content, terms, minScore).slice(
    0,
    RECALL_MAX_SNIPPETS,
  );
  const lines: string[] = [];
  let used = 0;
  const picked = ranked
    .filter((entry) => {
      const line = `${entry.item.role === "user" ? "作者" : "AI"}（${entry.item.createdAt.slice(0, 10)}）：${snippetAround(entry.item.content, entry.matched)}`;
      const cost = estimateTokens(line);
      if (used + cost > budget) return false;
      used += cost;
      lines.push(line);
      return true;
    })
    .map((entry) => entry.item);
  if (picked.length === 0) return { text: "", count: 0 };
  return {
    text: ["【回查到的旧对话片段】（已归档的早期对话，供参考）", ...lines].join("\n"),
    count: picked.length,
  };
}

function bodyHeader(fullText: boolean): string {
  return fullText
    ? "【正文原文】以下是全部章节的原文。"
    : "【正文原文】资料较多，只放入了下列章节的原文；其余章节请参考上面的「章节摘要索引」，需要细节时可以请作者提供。";
}

function describeLabel(params: {
  fullText: boolean;
  onlyCurrentNovel: boolean;
  totalChapters: number;
  includedChapters: number;
  currentNovelAll: boolean;
  otherNovels: number;
  otherIncluded: number;
  otherTotal: number;
  retrieved: number;
  recalled: number;
  droppedHistory: number;
}): string {
  let base: string;
  if (params.totalChapters === 0) base = "暂无正文";
  else if (params.fullText) base = params.onlyCurrentNovel ? "当前小说全文原文" : "全文原文";
  else if (params.currentNovelAll && params.otherNovels > 0 && params.otherIncluded === 0)
    base = "当前小说全文 + 其他小说摘要";
  else if (params.currentNovelAll && params.otherNovels > 0)
    base = `当前小说全文 + 其他小说部分原文（${params.otherIncluded}/${params.otherTotal} 章）+ 摘要`;
  else base = `部分原文（${params.includedChapters}/${params.totalChapters} 章）+ 全部摘要`;
  const parts = [base];
  if (params.retrieved > 0) parts.push(`检索 ${params.retrieved} 章`);
  if (params.recalled > 0) parts.push(`回查旧对话 ${params.recalled} 段`);
  if (params.droppedHistory > 0) parts.push(`较早 ${params.droppedHistory} 条对话未发送`);
  return parts.join(" · ");
}

export function assembleNovelRequest(input: AssemblyInput): AssemblyResult {
  const refs = allChapterRefs(input);
  const position = positionSnapshot(input, refs);
  const names = noteNamesFrom(input.novels);
  const terms = extractSearchTerms({
    question: input.question,
    nearbyText: position?.selectedText || undefined,
    entities: entityNames(input.novels),
  });

  const fixedBlocks = [
    formatCoreMemory(input.coreMemory),
    formatAuthorNotes(input.notes, names),
    formatNovelInfoBlock({
      novels: input.novels,
      currentNovelId: input.currentNovelId,
      currentChapterId: input.currentChapterId,
    }),
    formatSummaryIndex(input.novels),
  ];
  const currentRef = refs.find((r) => r.isCurrentChapter) ?? null;
  const currentText = currentRef ? chapterText(currentRef, input) : "";
  const snapshotText = position?.text ?? "";
  const fixedTokens =
    estimateTokens(input.systemPrompt) +
    fixedBlocks.reduce((sum, block) => sum + estimateTokens(block), 0) +
    estimateTokens(currentText) +
    estimateTokens(snapshotText) +
    estimateTokens(input.question);

  const otherRefs = refs.filter((r) => r !== currentRef);
  const textCost = new Map(otherRefs.map((r) => [r, estimateTokens(chapterText(r, input))]));
  const allOtherTokens = [...textCost.values()].reduce((a, b) => a + b, 0);
  const historyTokens = input.history.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const fullRecall = recallBlock(input.archived, terms, input.question, 2000);
  const fullTokens =
    fixedTokens + allOtherTokens + historyTokens + estimateTokens(fullRecall.text) + 40;

  const fullText = fullTokens <= input.budget;
  let included: ChapterRef[];
  const retrieved = new Map<ChapterRef, string>();
  let history = input.history;
  let recall = fullRecall;

  if (fullText) {
    included = refs;
  } else {
    let remaining = Math.max(0, input.budget - fixedTokens - 40);
    history = fitHistory(input.history, Math.floor(remaining * 0.3));
    remaining -= history.reduce((sum, m) => sum + estimateTokens(m.content), 0);
    recall = recallBlock(input.archived, terms, input.question, Math.min(2000, remaining * 0.1));
    remaining -= estimateTokens(recall.text);

    const chosen = new Set<ChapterRef>();
    const tryAdd = (ref: ChapterRef, reason?: string) => {
      if (chosen.has(ref) || ref === currentRef) return;
      const cost = reason ? estimateTokens(chapterText(ref, input, reason)) : textCost.get(ref)!;
      if (cost > remaining) return;
      remaining -= cost;
      chosen.add(ref);
      if (reason) retrieved.set(ref, reason);
    };
    const currentIndex = currentRef?.index ?? 0;
    const byDistance = (a: ChapterRef, b: ChapterRef) =>
      Math.abs(a.index - currentIndex) - Math.abs(b.index - currentIndex) || a.index - b.index;
    const currentNovelRefs = otherRefs.filter((r) => r.isCurrentNovel).sort(byDistance);

    // 1) 当前小说前后两章 2) 检索命中的章节 3) 当前小说其余章节由近及远 4) 其他小说
    for (const ref of currentNovelRefs.filter((r) => Math.abs(r.index - currentIndex) <= 2)) {
      tryAdd(ref);
    }
    const ranked = rankDocuments(
      otherRefs.filter((r) => !chosen.has(r)),
      (r) => `${r.chapter.title}\n${r.chapter.content}`,
      terms,
    );
    for (const hit of ranked) tryAdd(hit.item, describeMatch(hit.matched));
    for (const ref of currentNovelRefs) tryAdd(ref);
    for (const ref of otherRefs.filter((r) => !r.isCurrentNovel)) tryAdd(ref);
    included = refs.filter((r) => r === currentRef || chosen.has(r));
  }

  const bodyRefs = included.filter((r) => !retrieved.has(r));
  const bodyBlock =
    refs.length === 0
      ? ""
      : [bodyHeader(fullText), ...bodyRefs.map((r) => chapterText(r, input))].join("\n\n");
  const retrievalBlock =
    retrieved.size === 0
      ? ""
      : [
          "【检索到的相关章节】（根据作者的提问找到的章节原文）",
          ...included
            .filter((r) => retrieved.has(r))
            .map((r) => chapterText(r, input, retrieved.get(r))),
        ].join("\n\n");

  const contextText = [...fixedBlocks, bodyBlock, retrievalBlock, recall.text, "【资料结束】"]
    .filter(Boolean)
    .join("\n\n");
  const messages: AiMessage[] = [
    { role: "system", content: input.systemPrompt },
    { role: "system", content: contextText },
  ];
  if (snapshotText) messages.push({ role: "system", content: snapshotText });
  messages.push(...history.map((m) => ({ role: m.role, content: m.content })));
  if (input.question) messages.push({ role: "user", content: input.question });

  const otherNovelRefs = refs.filter((r) => !r.isCurrentNovel);
  const currentNovelTotal = refs.filter((r) => r.isCurrentNovel).length;
  const label = describeLabel({
    fullText,
    onlyCurrentNovel: input.onlyCurrentNovel,
    totalChapters: refs.length,
    includedChapters: included.length,
    currentNovelAll:
      currentNovelTotal > 0 &&
      included.filter((r) => r.isCurrentNovel).length === currentNovelTotal,
    otherNovels: new Set(otherNovelRefs.map((r) => r.novel.novel.id)).size,
    otherIncluded: included.filter((r) => !r.isCurrentNovel).length,
    otherTotal: otherNovelRefs.length,
    retrieved: retrieved.size,
    recalled: recall.count,
    droppedHistory: input.history.length - history.length,
  });

  return {
    messages,
    label,
    tokens: messages.reduce((sum, m) => sum + estimateTokens(m.content), 0),
    fullTokens,
    fullText,
    includedChapters: included.length,
    totalChapters: refs.length,
    retrievedChapterIds: [...retrieved.keys()].map((r) => r.chapter.id),
    recalledMessages: recall.count,
    droppedHistory: input.history.length - history.length,
    position,
    summaryIndex: fixedBlocks[3]!,
  };
}
