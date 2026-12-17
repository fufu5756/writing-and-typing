import type { AuthorNote } from "../types";

/**
 * 伏笔到期提醒（§5.5.3 第 9 条）：按计划回收的章节分组未回收的交代。
 * 只认章节 id，所以插入、调整章节顺序后提醒仍跟着原来那一章；章节删除后自然不再出现。
 */
export function dueNotesByChapter(
  notes: readonly AuthorNote[],
  chapterIds: readonly string[],
): Map<string, AuthorNote[]> {
  const live = new Set(chapterIds);
  const due = new Map<string, AuthorNote[]>();
  for (const note of notes) {
    if (note.status !== "open" || !note.targetChapterId || !live.has(note.targetChapterId))
      continue;
    const list = due.get(note.targetChapterId) ?? [];
    list.push(note);
    due.set(note.targetChapterId, list);
  }
  return due;
}
