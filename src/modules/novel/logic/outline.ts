import type { AuthorNote } from "../types";

export interface OutlineChapterInput {
  id: string;
  title: string;
  wordCount: number;
  summary: string | null;
  summaryStale: boolean;
}

export interface OutlineCard {
  id: string;
  title: string;
  wordCount: number;
  summary: string;
  summaryStale: boolean;
  openNotes: string[];
}

export interface BookOutline {
  cards: OutlineCard[];
  /** 未回收、且没有绑到现存章节的伏笔 */
  unboundNotes: string[];
}

/** 本书的交代：属于这本书，或没写小说 id 但计划回收本章、或还没指定小说。 */
export function notesForBook(
  notes: readonly AuthorNote[],
  novelId: string,
  chapterIds: readonly string[],
): AuthorNote[] {
  const live = new Set(chapterIds);
  return notes.filter((note) => {
    if (note.novelId === novelId) return true;
    if (note.novelId) return false;
    if (note.targetChapterId) return live.has(note.targetChapterId);
    return true;
  });
}

function summaryText(chapter: OutlineChapterInput): string {
  const text = chapter.summary?.trim() ?? "";
  if (!text) return "（还没有章节摘要）";
  return chapter.summaryStale ? `${text}（正文已改，摘要可能过时）` : text;
}

/** 用已有的章节标题、字数、摘要和未回收伏笔排出只读大纲。 */
export function buildBookOutline(
  chapters: readonly OutlineChapterInput[],
  notes: readonly AuthorNote[],
): BookOutline {
  const live = new Set(chapters.map((chapter) => chapter.id));
  const open = notes.filter((note) => note.status === "open");
  const cards = chapters.map((chapter) => ({
    id: chapter.id,
    title: chapter.title,
    wordCount: chapter.wordCount,
    summary: summaryText(chapter),
    summaryStale: chapter.summaryStale,
    openNotes: open
      .filter((note) => note.targetChapterId === chapter.id)
      .map((note) => note.content),
  }));
  const unboundNotes = open
    .filter((note) => !note.targetChapterId || !live.has(note.targetChapterId))
    .map((note) => note.content);
  return { cards, unboundNotes };
}
