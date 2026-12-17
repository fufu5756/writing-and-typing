import { BOOK_SEARCH_CONTEXT_CHARS } from "../constants";
import type { ChapterWithContent } from "../types";

export interface SearchOptions {
  caseSensitive: boolean;
}

export interface TextMatch {
  from: number;
  to: number;
}

export interface BookMatch extends TextMatch {
  chapterId: string;
  chapterTitle: string;
  before: string;
  match: string;
  after: string;
}

function normalize(text: string, options: SearchOptions): string {
  return options.caseSensitive ? text : text.toLowerCase();
}

/**
 * 按字面量查找所有不重叠的匹配（不支持正则，避免 `*`、`.` 等符号被误解释）。
 * 偏移量是 JS 字符串下标，与 CodeMirror 文档位置一致。
 */
export function findInText(text: string, query: string, options: SearchOptions): TextMatch[] {
  if (!query) return [];
  const haystack = normalize(text, options);
  const needle = normalize(query, options);
  const matches: TextMatch[] = [];
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    matches.push({ from: index, to: index + needle.length });
    index = haystack.indexOf(needle, index + needle.length);
  }
  return matches;
}

/** §5.4：全书查找，列出所有章节中的匹配位置 */
export function findInBook(
  chapters: ChapterWithContent[],
  query: string,
  options: SearchOptions,
): BookMatch[] {
  return chapters.flatMap((chapter) =>
    findInText(chapter.content, query, options).map((match) => ({
      ...match,
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      before: chapter.content.slice(
        Math.max(0, match.from - BOOK_SEARCH_CONTEXT_CHARS),
        match.from,
      ),
      match: chapter.content.slice(match.from, match.to),
      after: chapter.content.slice(match.to, match.to + BOOK_SEARCH_CONTEXT_CHARS),
    })),
  );
}

export function replaceInText(
  text: string,
  query: string,
  replacement: string,
  options: SearchOptions,
): { text: string; count: number } {
  const matches = findInText(text, query, options);
  if (matches.length === 0) return { text, count: 0 };
  let result = "";
  let cursor = 0;
  for (const match of matches) {
    result += text.slice(cursor, match.from) + replacement;
    cursor = match.to;
  }
  return { text: result + text.slice(cursor), count: matches.length };
}

export interface BookReplacePlan {
  totalMatches: number;
  chapters: Array<{ chapterId: string; count: number; newContent: string }>;
}

/** §5.4：全书替换前先算出将替换的数量，供二次确认 */
export function planBookReplace(
  chapters: ChapterWithContent[],
  query: string,
  replacement: string,
  options: SearchOptions,
): BookReplacePlan {
  const affected = chapters
    .map((chapter) => {
      const { text, count } = replaceInText(chapter.content, query, replacement, options);
      return { chapterId: chapter.id, count, newContent: text };
    })
    .filter((chapter) => chapter.count > 0);
  return {
    totalMatches: affected.reduce((sum, chapter) => sum + chapter.count, 0),
    chapters: affected,
  };
}
