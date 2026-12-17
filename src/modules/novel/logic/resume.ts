import type { LastWriting, ResumeEntry } from "../../../shared/resume/lastWriting";
import { getChapterMeta } from "../data/chapterRepository";
import { getNovel } from "../data/novelRepository";

/** 首页「继续上次写作」：章节或小说在回收站里就不显示入口 */
export async function describeNovelResume(record: LastWriting): Promise<ResumeEntry | null> {
  const chapter = await getChapterMeta(record.targetId);
  if (!chapter) return null;
  const novel = await getNovel(chapter.novelId);
  if (!novel) return null;
  const params = new URLSearchParams({ chapter: chapter.id, resume: "1" });
  return {
    title: `《${novel.title}》`,
    detail: chapter.title || "未命名章节",
    path: `/novel/${novel.id}?${params.toString()}`,
  };
}
