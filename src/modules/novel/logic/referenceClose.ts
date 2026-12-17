/** 参考面板正在对照的章节：被删掉，或主编辑器切到同一章时，面板应关闭。 */
export function shouldClearReferencedChapter(
  referencedChapterId: string | null,
  options: {
    deletedChapterId?: string;
    openedChapterId?: string;
    liveChapterIds?: readonly string[];
  },
): boolean {
  if (!referencedChapterId) return false;
  if (options.deletedChapterId && referencedChapterId === options.deletedChapterId) return true;
  if (options.openedChapterId && referencedChapterId === options.openedChapterId) return true;
  if (options.liveChapterIds && !options.liveChapterIds.includes(referencedChapterId)) return true;
  return false;
}
