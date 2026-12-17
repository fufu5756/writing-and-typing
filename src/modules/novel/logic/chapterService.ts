import * as chapters from "../data/chapterRepository";
import { getNovel, touchNovel } from "../data/novelRepository";
import { insertRecycleEntry } from "../data/recycleBinRepository";
import type { ChapterMeta } from "../types";
import { createSnapshot } from "./revisionService";
import { defaultChapterTitle, normalizeChapterTitle } from "./titles";
import { countNovelChars } from "./wordCount";

export interface ChapterRecyclePayload {
  title: string;
  novelId: string;
  novelTitle: string;
}

export function listChapters(novelId: string): Promise<ChapterMeta[]> {
  return chapters.listChapterMetas(novelId);
}

export function listChapterOutline(novelId: string) {
  return chapters.listChapterOutlineRows(novelId);
}

export async function createChapter(novelId: string): Promise<ChapterMeta> {
  const existing = await chapters.listChapterMetas(novelId);
  const sortOrder = await chapters.nextChapterSortOrder(novelId);
  const chapter = await chapters.insertChapter(
    novelId,
    defaultChapterTitle(existing.length + 1),
    sortOrder,
  );
  await touchNovel(novelId);
  return chapter;
}

export async function renameChapter(chapterId: string, title: string): Promise<string> {
  const normalized = normalizeChapterTitle(title);
  await chapters.updateChapterTitle(chapterId, normalized);
  return normalized;
}

export async function reorderChapters(orderedIds: string[]): Promise<void> {
  await chapters.updateChapterOrder(orderedIds);
}

export async function loadChapterContent(chapterId: string): Promise<string> {
  return (await chapters.getChapterContent(chapterId)) ?? "";
}

export async function saveChapterContent(
  novelId: string,
  chapterId: string,
  content: string,
): Promise<{ wordCount: number; updatedAt: string }> {
  const wordCount = countNovelChars(content);
  const updatedAt = await chapters.updateChapterContent(chapterId, content, wordCount);
  await touchNovel(novelId);
  return { wordCount, updatedAt };
}

/**
 * 删除章节：先存「删除章节前」快照，再写回收站条目，最后标记删除。
 * 顺序保证任何一步中断都不会丢正文（最坏情况是回收站多一条可恢复的条目）。
 */
export async function deleteChapter(chapterId: string): Promise<void> {
  const meta = await chapters.getChapterMeta(chapterId);
  if (!meta) return;
  const content = (await chapters.getChapterContent(chapterId)) ?? "";
  await createSnapshot(chapterId, content, "before_delete");
  const novel = await getNovel(meta.novelId, true);
  const payload: ChapterRecyclePayload = {
    title: meta.title,
    novelId: meta.novelId,
    novelTitle: novel?.title ?? "",
  };
  const { deletedAt } = await insertRecycleEntry("chapter", chapterId, payload);
  await chapters.setChapterDeletedAt(chapterId, deletedAt);
  await touchNovel(meta.novelId);
}
