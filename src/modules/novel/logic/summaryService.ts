import type { CompleteFn } from "../../../shared/ai/background";
import { estimateTokens } from "../../../shared/utils/tokenEstimate";
import { SUMMARY_IDLE_MS } from "../constants";
import {
  getChapterForAi,
  listChapterMetas,
  listChaptersNeedingSummary,
  setChapterSummary,
} from "../data/chapterRepository";
import { getNovel } from "../data/novelRepository";
import { buildSummaryMergeMessages, buildSummaryMessages } from "./aiPrompt";
import { chapterNumberLabel } from "./position";

const MAX_SUMMARY_CHARS = 800;

export type SummaryOutcome = "updated" | "changed" | "empty" | "missing";

function splitIntoParts(content: string, partTokens: number): string[] {
  if (estimateTokens(content) <= partTokens) return [content];
  // 按段落切，尽量不在段落中间断开
  const paragraphs = content.split("\n");
  const parts: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    const candidate = current ? `${current}\n${paragraph}` : paragraph;
    if (estimateTokens(candidate) > partTokens && current) {
      parts.push(current);
      current = paragraph;
    } else {
      current = candidate;
    }
    while (estimateTokens(current) > partTokens) {
      const cut = Math.max(200, Math.floor(partTokens * 1.2));
      parts.push(current.slice(0, cut));
      current = current.slice(cut);
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function clip(summary: string): string {
  const text = summary.trim();
  return text.length > MAX_SUMMARY_CHARS ? `${text.slice(0, MAX_SUMMARY_CHARS)}……` : text;
}

/**
 * 为一章生成摘要（§5.5.3 第 4 条）。生成期间正文又改了就不写入（下次再生成）。
 * 章节太长装不进模型时分段摘要再合并。
 */
export async function generateChapterSummary(params: {
  chapterId: string;
  complete: CompleteFn;
  contextLimit: number;
  signal?: AbortSignal;
}): Promise<SummaryOutcome> {
  const chapter = await getChapterForAi(params.chapterId);
  if (!chapter) return "missing";
  if (!chapter.content.trim()) return "empty";
  const [metas, novel] = await Promise.all([
    listChapterMetas(chapter.novelId),
    getNovel(chapter.novelId),
  ]);
  const index = Math.max(
    0,
    metas.findIndex((c) => c.id === chapter.id),
  );
  const novelTitle = novel?.title ?? "";
  const chapterLabel = chapterNumberLabel(index, chapter.title);

  const partTokens = Math.max(2000, Math.floor(params.contextLimit * 0.5));
  const parts = splitIntoParts(chapter.content, partTokens);
  let summary: string;
  if (parts.length === 1) {
    summary = await params.complete(
      buildSummaryMessages({ novelTitle, chapterLabel, content: chapter.content }),
      params.signal,
    );
  } else {
    const partial: string[] = [];
    for (const [i, part] of parts.entries()) {
      partial.push(
        await params.complete(
          buildSummaryMessages({
            novelTitle,
            chapterLabel,
            content: part,
            part: `第 ${i + 1}/${parts.length} 段`,
          }),
          params.signal,
        ),
      );
    }
    summary = await params.complete(
      buildSummaryMergeMessages({ novelTitle, chapterLabel, parts: partial }),
      params.signal,
    );
  }
  if (params.signal?.aborted) return "changed";
  if (!summary.trim()) throw new Error("AI 没有返回摘要");
  return (await setChapterSummary(chapter.id, clip(summary), chapter.updatedAt))
    ? "updated"
    : "changed";
}

/**
 * 后台补齐摘要：只处理停止编辑超过 2 分钟的章节，避免作者还在写时反复生成。
 * 返回更新的章节数。
 */
export async function refreshStaleSummaries(params: {
  complete: CompleteFn;
  contextLimit: number;
  signal?: AbortSignal;
  now?: number;
  /** 正在编辑的章节不处理 */
  skipChapterId?: string | null;
  limit?: number;
}): Promise<number> {
  const now = params.now ?? Date.now();
  const candidates = (await listChaptersNeedingSummary()).filter(
    (c) =>
      c.id !== params.skipChapterId && now - new Date(c.updatedAt).getTime() >= SUMMARY_IDLE_MS,
  );
  let updated = 0;
  for (const candidate of candidates.slice(0, params.limit ?? 5)) {
    if (params.signal?.aborted) break;
    const outcome = await generateChapterSummary({
      chapterId: candidate.id,
      complete: params.complete,
      contextLimit: params.contextLimit,
      signal: params.signal,
    });
    if (outcome === "updated") updated++;
  }
  return updated;
}
