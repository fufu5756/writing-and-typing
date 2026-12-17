import { listChaptersWithContent, updateChapterContent } from "../data/chapterRepository";
import { touchNovel } from "../data/novelRepository";
import { findInBook, planBookReplace, type BookMatch, type SearchOptions } from "./bookSearch";
import { createSnapshot } from "./revisionService";
import { countNovelChars } from "./wordCount";

export async function searchBook(
  novelId: string,
  query: string,
  options: SearchOptions,
): Promise<BookMatch[]> {
  return findInBook(await listChaptersWithContent(novelId), query, options);
}

export async function countBookReplacements(
  novelId: string,
  query: string,
  replacement: string,
  options: SearchOptions,
): Promise<number> {
  const plan = planBookReplace(await listChaptersWithContent(novelId), query, replacement, options);
  return plan.totalMatches;
}

export class ReplaceCountChangedError extends Error {}

/**
 * §5.4 全书替换：重新读取最新正文，核对数量与用户确认时一致，每章先存「全书替换前」快照再写入。
 * 返回被修改的章节及新正文。
 */
export async function executeBookReplace(
  novelId: string,
  query: string,
  replacement: string,
  options: SearchOptions,
  confirmedCount: number,
): Promise<Array<{ chapterId: string; content: string; wordCount: number }>> {
  const current = await listChaptersWithContent(novelId);
  const plan = planBookReplace(current, query, replacement, options);
  if (plan.totalMatches !== confirmedCount) {
    throw new ReplaceCountChangedError(
      `匹配数量已变化（确认时 ${confirmedCount} 处，现在 ${plan.totalMatches} 处），请重新查找后再替换。`,
    );
  }
  const byId = new Map(current.map((chapter) => [chapter.id, chapter.content]));
  const changed: Array<{ chapterId: string; content: string; wordCount: number }> = [];
  for (const item of plan.chapters) {
    await createSnapshot(item.chapterId, byId.get(item.chapterId) ?? "", "before_replace");
    const wordCount = countNovelChars(item.newContent);
    await updateChapterContent(item.chapterId, item.newContent, wordCount);
    changed.push({ chapterId: item.chapterId, content: item.newContent, wordCount });
  }
  if (changed.length > 0) await touchNovel(novelId);
  return changed;
}
