import { saveTextFile } from "../../../shared/files/appFiles";
import { listChaptersWithContent } from "../data/chapterRepository";
import { getNovel } from "../data/novelRepository";
import type { ChapterWithContent } from "../types";

/** §16.2.6 作品导出：单本小说导出为 TXT 或 Markdown，章节按目录顺序，不含已删除的章节 */
export type NovelExportFormat = "txt" | "md";

interface ExportSource {
  title: string;
  synopsis: string;
  chapters: Array<Pick<ChapterWithContent, "title" | "content">>;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function buildNovelTxt(source: ExportSource): string {
  const parts = [source.title];
  if (source.synopsis.trim()) parts.push(`简介：\n${normalizeNewlines(source.synopsis.trim())}`);
  for (const chapter of source.chapters) {
    parts.push(`${chapter.title}\n\n${normalizeNewlines(chapter.content).replace(/\s+$/, "")}`);
  }
  return `${parts.join("\n\n\n")}\n`;
}

/** 行首这些字符在 Markdown 里会变成标题、引用、列表、分隔线，导出时转义成普通文字 */
const MARKDOWN_LINE_START = /^(\s*)(#|>|[-*+](?=\s|$)|\d+[.)](?=\s|$)|```|~~~|={3,}|-{3,})/;

function escapeMarkdownLine(line: string): string {
  return line.replace(MARKDOWN_LINE_START, (_, space: string, mark: string) => `${space}\\${mark}`);
}

/** 正文按行分段：每行之间空一行，Markdown 阅读器里才会显示为分开的段落 */
function markdownParagraphs(text: string): string {
  return normalizeNewlines(text)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .map(escapeMarkdownLine)
    .join("\n\n");
}

export function buildNovelMarkdown(source: ExportSource): string {
  const parts = [`# ${source.title}`];
  if (source.synopsis.trim()) {
    parts.push(
      normalizeNewlines(source.synopsis.trim())
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    );
  }
  for (const chapter of source.chapters) {
    const body = markdownParagraphs(chapter.content);
    parts.push(body ? `## ${chapter.title}\n\n${body}` : `## ${chapter.title}`);
  }
  return `${parts.join("\n\n")}\n`;
}

/** 文件名里不能有的字符换成下划线 */
export function exportFileName(title: string, format: NovelExportFormat): string {
  const safe =
    [...title]
      .map((ch) => (ch.charCodeAt(0) < 0x20 || '\\/:*?"<>|'.includes(ch) ? "_" : ch))
      .join("")
      .trim() || "未命名小说";
  return `${safe}.${format}`;
}

/** 读取数据库里的最新内容并让我选位置保存；返回保存路径，取消时返回 null */
export async function exportNovel(
  novelId: string,
  format: NovelExportFormat,
): Promise<string | null> {
  const novel = await getNovel(novelId);
  if (!novel) throw new Error("找不到这本小说");
  const source: ExportSource = {
    title: novel.title,
    synopsis: novel.synopsis,
    chapters: await listChaptersWithContent(novelId),
  };
  const content = format === "txt" ? buildNovelTxt(source) : buildNovelMarkdown(source);
  return saveTextFile(
    exportFileName(novel.title, format),
    content,
    format === "txt"
      ? { name: "纯文本", extensions: ["txt"] }
      : { name: "Markdown", extensions: ["md"] },
  );
}
