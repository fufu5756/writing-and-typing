import { updateChapterContent } from "../data/chapterRepository";
import { touchNovel } from "../data/novelRepository";
import * as revisions from "../data/revisionRepository";
import type { ChapterRevision, ChapterRevisionMeta, RevisionReason } from "../types";
import { selectRevisionsToPrune } from "./revisionPolicy";
import { countNovelChars } from "./wordCount";

/** 写入快照后按「最多 50 个、手动不删」清理（§16.2.2） */
export async function createSnapshot(
  chapterId: string,
  content: string,
  reason: RevisionReason,
): Promise<ChapterRevisionMeta> {
  const meta = await revisions.insertRevision(chapterId, content, countNovelChars(content), reason);
  const all = await revisions.listRevisionMetas(chapterId);
  const toDelete = selectRevisionsToPrune(all);
  if (toDelete.length > 0) await revisions.deleteRevisions(toDelete);
  return meta;
}

/** 5 分钟定时快照：内容和最近一个快照相同时不重复保存 */
export async function autoSnapshotIfChanged(
  chapterId: string,
  content: string,
): Promise<ChapterRevisionMeta | null> {
  const latest = await revisions.getLatestRevisionContent(chapterId);
  if (latest === content) return null;
  if (latest === null && content === "") return null;
  return createSnapshot(chapterId, content, "auto");
}

export function listRevisions(chapterId: string): Promise<ChapterRevisionMeta[]> {
  return revisions.listRevisionMetas(chapterId);
}

export function getRevision(id: string): Promise<ChapterRevision | null> {
  return revisions.getRevision(id);
}

/**
 * 「插入到光标处」：先把当前正文存为「插入 AI 内容前」快照，成功后才交给编辑器插入。
 * 快照写入失败时抛错，正文不动。返回编辑器是否插入成功（章节已切走时为 false）。
 */
export async function insertAiReply(params: {
  chapterId: string;
  currentContent: string;
  text: string;
  insert: (chapterId: string, text: string) => boolean;
}): Promise<boolean> {
  await createSnapshot(params.chapterId, params.currentContent, "before_ai_insert");
  return params.insert(params.chapterId, params.text);
}

/**
 * 恢复某个版本：先把当前正文存为「恢复版本前」快照，再写回该版本内容。返回恢复后的正文。
 */
export async function restoreRevision(
  novelId: string,
  revisionId: string,
  currentContent: string,
): Promise<{ chapterId: string; content: string; wordCount: number }> {
  const revision = await revisions.getRevision(revisionId);
  if (!revision) throw new Error("该版本已不存在。");
  await createSnapshot(revision.chapterId, currentContent, "before_restore");
  const wordCount = countNovelChars(revision.content);
  await updateChapterContent(revision.chapterId, revision.content, wordCount);
  await touchNovel(novelId);
  return { chapterId: revision.chapterId, content: revision.content, wordCount };
}
