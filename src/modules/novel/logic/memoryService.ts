import type { CompleteFn } from "../../../shared/ai/background";
import { nowIso } from "../../../shared/utils/id";
import { estimateTokens } from "../../../shared/utils/tokenEstimate";
import { COMPACT_KEEP_RECENT_ROUNDS } from "../constants";
import * as noteRepo from "../data/authorNoteRepository";
import { listChapterMetas } from "../data/chapterRepository";
import * as chatRepo from "../data/chatMessageRepository";
import * as memoryRepo from "../data/coreMemoryRepository";
import { listNovelSummaries } from "../data/novelRepository";
import { insertRecycleEntry } from "../data/recycleBinRepository";
import type { AuthorNote, AuthorNoteFields, CoreMemoryVersion, NovelChatRecord } from "../types";
import {
  buildCompactionMessages,
  buildNoteExtractionMessages,
  parseExtractedNotes,
} from "./aiPrompt";
import { computeUserLines, ensureUserLines } from "./coreMemory";
import type { AuthorNoteRecyclePayload } from "./recycleService";

/* ───────────── 核心记忆 ───────────── */

export function getCoreMemory(): Promise<CoreMemoryVersion | null> {
  return memoryRepo.getLatestCoreMemory();
}

export function listCoreMemoryVersions(): Promise<CoreMemoryVersion[]> {
  return memoryRepo.listCoreMemoryVersions();
}

/** 作者手动保存：新写的行记为手动行，以后压缩必须保留 */
export async function saveCoreMemoryByUser(content: string): Promise<CoreMemoryVersion> {
  const latest = await memoryRepo.getLatestCoreMemory();
  return memoryRepo.insertCoreMemoryVersion({
    content: content.trim(),
    editedByUser: true,
    userLines: computeUserLines(latest?.content ?? "", latest?.userLines ?? [], content),
    reason: "manual",
  });
}

/** 恢复某个历史版本（作为新版本保存，历史不丢） */
export async function restoreCoreMemoryVersion(id: string): Promise<CoreMemoryVersion | null> {
  const target = (await memoryRepo.listCoreMemoryVersions()).find((v) => v.id === id);
  if (!target) return null;
  return memoryRepo.insertCoreMemoryVersion({
    content: target.content,
    editedByUser: target.editedByUser,
    userLines: target.userLines,
    reason: "restore",
  });
}

/* ───────────── 作者交代事项清单 ───────────── */

export function listAuthorNotes(): Promise<AuthorNote[]> {
  return noteRepo.listAuthorNotes();
}

export function addAuthorNote(
  fields: AuthorNoteFields,
  source: AuthorNote["source"] = "manual",
  messageId: string | null = null,
): Promise<AuthorNote> {
  return noteRepo.insertAuthorNote({
    ...fields,
    content: fields.content.trim(),
    originalQuote: fields.originalQuote.trim(),
    source,
    messageId,
  });
}

export function updateAuthorNote(id: string, fields: Partial<AuthorNoteFields>): Promise<void> {
  return noteRepo.updateAuthorNote(id, fields);
}

/** 删除进回收站，可恢复 */
export async function deleteAuthorNote(id: string, novelTitle: string | null): Promise<void> {
  const note = await noteRepo.getAuthorNote(id);
  if (!note) return;
  const deletedAt = nowIso();
  await noteRepo.setAuthorNoteDeletedAt(id, deletedAt);
  // 交代事项不属于某本小说：不记 novelId，彻底删除小说时不会连带清掉回收站里的这一条
  const payload: AuthorNoteRecyclePayload = {
    title: note.content.slice(0, 40),
    novelId: null,
    novelTitle,
  };
  await insertRecycleEntry("author_note", id, payload);
}

/** 「已记住」提示里点「撤销」：直接删除，不进回收站 */
export function undoAuthorNote(id: string): Promise<void> {
  return noteRepo.hardDeleteAuthorNote(id);
}

/** 「记住这条」：把一条消息手动加入清单 */
export function rememberMessage(params: {
  message: { id: string; content: string };
  novelId: string | null;
  chapterId: string | null;
}): Promise<AuthorNote> {
  const text = params.message.content.trim();
  return addAuthorNote(
    {
      novelId: params.novelId,
      chapterId: params.chapterId,
      content: text.length > 200 ? `${text.slice(0, 200)}……` : text,
      originalQuote: text,
      status: "open",
    },
    "manual",
    params.message.id,
  );
}

async function resolveNovelAndChapter(
  novelTitle: string,
  chapterTitle: string,
  fallback: { novelId: string | null; chapterId: string | null },
): Promise<{ novelId: string | null; chapterId: string | null }> {
  let novelId = fallback.novelId;
  let chapterId = fallback.chapterId;
  if (novelTitle) {
    const clean = novelTitle.replace(/[《》]/g, "").trim();
    const found = (await listNovelSummaries()).find((n) => n.title.trim() === clean);
    if (found && found.id !== novelId) {
      novelId = found.id;
      chapterId = null;
    }
  }
  if (chapterTitle && novelId) {
    const metas = await listChapterMetas(novelId);
    const clean = chapterTitle.replace(/[「」]/g, "").trim();
    const byTitle = metas.find((c) => clean.includes(c.title.trim()) && c.title.trim());
    const numbered = /第\s*(\d+)\s*章/.exec(clean);
    const byNumber = numbered ? metas[Number(numbered[1]) - 1] : undefined;
    chapterId = byTitle?.id ?? byNumber?.id ?? chapterId;
  }
  return { novelId, chapterId };
}

/**
 * §5.5.3 第 9 条：每轮回复完成后让 AI 判断作者这条消息里有没有需要长期记住的交代，有就追加到清单。
 */
export async function extractNotesFromTurn(params: {
  complete: CompleteFn;
  signal?: AbortSignal;
  userText: string;
  assistantText: string;
  messageId: string;
  novelId: string | null;
  chapterId: string | null;
  currentNovelTitle: string | null;
  currentChapterLabel: string | null;
}): Promise<AuthorNote[]> {
  const existing = await noteRepo.listAuthorNotes();
  const raw = await params.complete(
    buildNoteExtractionMessages({
      userText: params.userText,
      assistantText: params.assistantText,
      existingNotes: existing.map((n) => n.content),
      currentNovel: params.currentNovelTitle,
      currentChapter: params.currentChapterLabel,
    }),
    params.signal,
  );
  if (params.signal?.aborted) return [];
  const known = new Set(existing.map((n) => n.content.trim()));
  const added: AuthorNote[] = [];
  for (const note of parseExtractedNotes(raw)) {
    if (known.has(note.content)) continue;
    known.add(note.content);
    const where = await resolveNovelAndChapter(note.novel, note.chapter, params);
    added.push(
      await addAuthorNote(
        {
          ...where,
          content: note.content,
          originalQuote: note.quote || params.userText.slice(0, 200),
          status: "open",
        },
        "auto",
        params.messageId,
      ),
    );
  }
  return added;
}

/* ───────────── 压缩 ───────────── */

/** 按轮切分：每轮从作者的一条消息开始 */
export function splitRounds(records: NovelChatRecord[]): NovelChatRecord[][] {
  const rounds: NovelChatRecord[][] = [];
  for (const record of records) {
    if (record.role === "user" || rounds.length === 0) rounds.push([record]);
    else rounds[rounds.length - 1]!.push(record);
  }
  return rounds;
}

function chunkDialogue(
  records: NovelChatRecord[],
  chunkTokens: number,
): Array<Array<{ role: "user" | "assistant"; content: string }>> {
  const chunks: Array<Array<{ role: "user" | "assistant"; content: string }>> = [];
  let current: Array<{ role: "user" | "assistant"; content: string }> = [];
  let used = 0;
  for (const record of records) {
    if (!record.content.trim()) continue;
    // 单条消息超过一块的容量时截断（原文仍完整保存在对话记录里）
    const maxChars = Math.max(500, chunkTokens);
    const content =
      record.content.length > maxChars ? `${record.content.slice(0, maxChars)}……` : record.content;
    const cost = estimateTokens(content);
    if (used + cost > chunkTokens && current.length > 0) {
      chunks.push(current);
      current = [];
      used = 0;
    }
    current.push({ role: record.role, content });
    used += cost;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export class NothingToCompactError extends Error {
  constructor() {
    super("没有可以压缩的较早对话（最近几轮对话会保留原文）。");
  }
}

export interface CompactionResult {
  archived: number;
  version: CoreMemoryVersion;
  restoredUserLines: string[];
}

/**
 * §5.5.3 第 7、8 条：较早的对话连同当前核心记忆交给 AI，输出新的核心记忆；
 * 成功后旧对话标记为已归档（仍保存在本地），核心记忆存为新版本。交代事项清单不参与改写。
 */
export async function compactConversation(params: {
  complete: CompleteFn;
  contextLimit: number;
  signal?: AbortSignal;
  keepRounds?: number;
  /** 上次请求没能放入原文的章节摘要 */
  omittedChapters?: string;
}): Promise<CompactionResult> {
  const keep = params.keepRounds ?? COMPACT_KEEP_RECENT_ROUNDS;
  const records = (await chatRepo.listChatMessages(false)).filter((r) => r.status !== "streaming");
  const rounds = splitRounds(records);
  const older = rounds.slice(0, Math.max(0, rounds.length - keep)).flat();
  if (older.length === 0) throw new NothingToCompactError();

  const latest = await memoryRepo.getLatestCoreMemory();
  const userLines = latest?.userLines ?? [];
  const notes = (await noteRepo.listAuthorNotes()).map((n) => n.content);
  const overhead =
    estimateTokens(latest?.content ?? "") +
    estimateTokens(notes.join("\n")) +
    estimateTokens(params.omittedChapters ?? "") +
    1500;
  const chunkTokens = Math.max(1500, Math.floor(params.contextLimit * 0.5) - overhead);

  let memory = latest?.content ?? "";
  const chunks = chunkDialogue(older, chunkTokens);
  for (const [index, dialogue] of chunks.entries()) {
    const next = await params.complete(
      buildCompactionMessages({
        coreMemory: memory,
        userLines,
        notes,
        dialogue,
        omittedChapters: index === 0 ? params.omittedChapters : undefined,
      }),
      params.signal,
    );
    if (params.signal?.aborted) throw new DOMException("已取消", "AbortError");
    if (!next.trim()) throw new Error("AI 没有返回新的核心记忆，本次未压缩。");
    memory = next.trim();
  }

  const ensured = ensureUserLines(memory, userLines);
  const version = await memoryRepo.insertCoreMemoryVersion({
    content: ensured.content,
    editedByUser: latest?.editedByUser ?? false,
    userLines,
    reason: "compact",
  });
  await chatRepo.archiveChatMessages(older.map((r) => r.id));
  return { archived: older.length, version, restoredUserLines: ensured.restored };
}

/** 未归档对话的轮数和较早部分（可压缩部分）的 token */
export async function compactionStats(keepRounds = COMPACT_KEEP_RECENT_ROUNDS): Promise<{
  rounds: number;
  olderTokens: number;
}> {
  const rounds = splitRounds(await chatRepo.listChatMessages(false));
  const older = rounds.slice(0, Math.max(0, rounds.length - keepRounds)).flat();
  return {
    rounds: rounds.length,
    olderTokens: older.reduce((sum, r) => sum + estimateTokens(r.content), 0),
  };
}

/**
 * §5.5.3 第 7 条：近期对话超过 N 轮，或完整请求超过上下文上限 × 阈值时压缩。
 * 可压缩的旧对话太少时压缩没有意义（资料本身大），不触发。
 */
export function shouldCompact(params: {
  rounds: number;
  maxRounds: number;
  fullRequestTokens: number;
  contextLimit: number;
  threshold: number;
  olderTokens: number;
  minOlderTokens: number;
}): boolean {
  if (params.olderTokens <= 0) return false;
  if (params.rounds > params.maxRounds) return true;
  return (
    params.fullRequestTokens > params.contextLimit * params.threshold &&
    params.olderTokens >= params.minOlderTokens
  );
}
