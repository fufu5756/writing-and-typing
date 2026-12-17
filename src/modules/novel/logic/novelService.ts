import { deleteCoverFile } from "../../../shared/files/appFiles";
import * as chapters from "../data/chapterRepository";
import * as novels from "../data/novelRepository";
import { insertRecycleEntry } from "../data/recycleBinRepository";
import type { Novel, NovelSummary } from "../types";
import { defaultChapterTitle, normalizeNovelTitle } from "./titles";

export interface NovelRecyclePayload {
  title: string;
}

export function filterNovelsByTitle(list: NovelSummary[], query: string): NovelSummary[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return list;
  return list.filter((novel) => novel.title.toLowerCase().includes(needle));
}

export function listNovels(): Promise<NovelSummary[]> {
  return novels.listNovelSummaries();
}

export function getNovel(id: string): Promise<Novel | null> {
  return novels.getNovel(id);
}

/** §16.4：新建小说时自动建「第一章」，避免空白工作台 */
export async function createNovel(title: string): Promise<Novel> {
  const novel = await novels.insertNovel(normalizeNovelTitle(title));
  await chapters.insertChapter(novel.id, defaultChapterTitle(1), 0);
  return novel;
}

export async function renameNovel(id: string, title: string): Promise<string> {
  const normalized = normalizeNovelTitle(title);
  await novels.updateNovelFields(id, { title: normalized });
  return normalized;
}

export async function updateSynopsis(id: string, synopsis: string): Promise<void> {
  await novels.updateNovelFields(id, { synopsis });
}

/** 软删除：进回收站，章节、人物、设定原样保留，恢复后全部回来 */
export async function deleteNovel(id: string): Promise<void> {
  const novel = await novels.getNovel(id);
  if (!novel) return;
  const payload: NovelRecyclePayload = { title: novel.title };
  const { deletedAt } = await insertRecycleEntry("novel", id, payload);
  await novels.setNovelDeletedAt(id, deletedAt);
}

/** 彻底删除（只从回收站调用）：数据库级联删除，并删掉封面文件 */
export async function purgeNovel(id: string): Promise<void> {
  const novel = await novels.getNovel(id, true);
  await novels.hardDeleteNovel(id);
  if (novel?.coverFile) await deleteCoverFile(novel.coverFile).catch(() => undefined);
}

export async function countNovels(): Promise<number> {
  return novels.countActiveNovels();
}
