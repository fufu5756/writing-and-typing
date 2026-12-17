import { CHARACTER_FIELD_LABELS } from "../constants";
import type { AuthorNote, Novel, NovelCharacter, NovelSettingEntry } from "../types";
import { chapterNumberLabel, EMPTY_CHAPTER_TEXT, insertCursorMark } from "./position";
import { countNovelChars } from "./wordCount";

/**
 * §5.5.3：请求里各层资料的纯文本格式（无数据库），由 contextAssembly 按预算取舍。
 */

export { EMPTY_CHAPTER_TEXT };

export interface AiContextVolume {
  id: string;
  title: string;
}

export interface AiContextChapter {
  id: string;
  title: string;
  volumeId: string | null;
  content: string;
  summary?: string | null;
  summaryStale?: boolean;
}

export interface AiContextNovel {
  novel: Novel;
  characters: NovelCharacter[];
  settingEntries: NovelSettingEntry[];
  volumes: AiContextVolume[];
  /** 按目录顺序 */
  chapters: AiContextChapter[];
}

export interface AiContextInput {
  /** 当前小说排在最前 */
  novels: AiContextNovel[];
  currentNovelId: string | null;
  currentChapterId: string | null;
}

export const CURRENT_MARK = "【当前正在编辑】";
const EMPTY_FIELD = "（未填写）";
const CHARACTER_DETAIL_FIELDS = [
  "role",
  "appearance",
  "personality",
  "background",
  "relationships",
  "notes",
] as const;

function orEmpty(text: string): string {
  return text.trim() ? text.trim() : EMPTY_FIELD;
}

/** 多行文本缩进对齐，保持原文换行 */
function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line, index) => (index === 0 ? line : `${prefix}${line}`))
    .join("\n");
}

function coverLine(novel: Novel): string {
  return novel.coverFile ? `封面：已设置（文件名 ${novel.coverFile}）` : "封面：未设置";
}

function charactersBlock(characters: NovelCharacter[]): string[] {
  if (characters.length === 0) return ["人物：暂无"];
  const lines = [`人物（${characters.length} 个）：`];
  characters.forEach((character, index) => {
    lines.push(`${index + 1}. ${character.name.trim() || "未命名人物"}`);
    for (const key of CHARACTER_DETAIL_FIELDS) {
      const value = character[key].trim();
      if (value) lines.push(`   ${CHARACTER_FIELD_LABELS[key]}：${indent(value, "   ")}`);
    }
  });
  return lines;
}

function settingsBlock(entries: NovelSettingEntry[]): string[] {
  if (entries.length === 0) return ["设定：暂无"];
  const lines = [`设定（${entries.length} 条）：`];
  entries.forEach((entry, index) => {
    lines.push(`${index + 1}. ${entry.name.trim() || "未命名设定"}`);
    lines.push(`   ${indent(orEmpty(entry.content), "   ")}`);
  });
  return lines;
}

export function volumeTitleOf(volumes: AiContextVolume[], volumeId: string | null): string | null {
  if (!volumeId) return null;
  return volumes.find((v) => v.id === volumeId)?.title ?? null;
}

function tocBlock(item: AiContextNovel, currentChapterId: string | null): string[] {
  if (item.chapters.length === 0) return ["目录：暂无章节"];
  const total = item.chapters.reduce((sum, c) => sum + countNovelChars(c.content), 0);
  const lines = [`目录（${item.chapters.length} 章，共 ${total} 字）：`];
  let lastVolume: string | null = null;
  item.chapters.forEach((chapter, index) => {
    const volume = volumeTitleOf(item.volumes, chapter.volumeId);
    if (volume && volume !== lastVolume) lines.push(`【${volume}】`);
    lastVolume = volume;
    const mark = chapter.id === currentChapterId ? ` ${CURRENT_MARK}` : "";
    lines.push(
      `${index + 1}. ${chapterNumberLabel(index, chapter.title)}（${countNovelChars(chapter.content)} 字）${mark}`,
    );
  });
  return lines;
}

function headerLine(input: AiContextInput): string {
  const current = input.novels.find((n) => n.novel.id === input.currentNovelId);
  if (!current) return "作者当前没有打开任何小说（在书架页面）。";
  const chapterIndex = current.chapters.findIndex((c) => c.id === input.currentChapterId);
  const chapter = current.chapters[chapterIndex];
  return chapter
    ? `作者当前正在编辑：《${current.novel.title}》 > ${chapterNumberLabel(chapterIndex, chapter.title)}`
    : `作者当前正在编辑：《${current.novel.title}》（未选中章节）`;
}

/** 第 4 层：所有小说的结构化信息（标题、封面、简介、人物、设定、目录），永远完整发送 */
export function formatNovelInfoBlock(input: AiContextInput): string {
  if (input.novels.length === 0) {
    return "【作者的小说资料】\n作者还没有创建任何小说。";
  }
  const blocks = input.novels.map((item, index) => {
    const isCurrent = item.novel.id === input.currentNovelId;
    return [
      `══════ 小说 ${index + 1}：《${item.novel.title}》${isCurrent ? CURRENT_MARK : ""} ══════`,
      coverLine(item.novel),
      `简介：${indent(orEmpty(item.novel.synopsis), "  ")}`,
      ...charactersBlock(item.characters),
      ...settingsBlock(item.settingEntries),
      ...tocBlock(item, isCurrent ? input.currentChapterId : null),
    ].join("\n");
  });
  return [
    `【作者的小说资料】共 ${input.novels.length} 本：标题、封面状态、简介、人物、设定和目录。`,
    headerLine(input),
    ...blocks,
  ].join("\n\n");
}

/** 第 5 层：章节摘要索引（每章一两句），资料装不下全文时 AI 靠它知道全书脉络 */
export function formatSummaryIndex(novels: AiContextNovel[]): string {
  const lines = ["【章节摘要索引】"];
  let any = false;
  for (const item of novels) {
    if (item.chapters.length === 0) continue;
    any = true;
    lines.push(`《${item.novel.title}》`);
    item.chapters.forEach((chapter, index) => {
      const label = chapterNumberLabel(index, chapter.title);
      let summary: string;
      if (!chapter.content.trim()) summary = EMPTY_CHAPTER_TEXT;
      else if (!chapter.summary?.trim()) summary = "（摘要尚未生成）";
      else
        summary = `${chapter.summary.trim()}${chapter.summaryStale ? "（正文已修改，摘要可能过时）" : ""}`;
      lines.push(`${label}：${summary}`);
    });
  }
  if (!any) lines.push("暂无章节。");
  return lines.join("\n");
}

export interface ChapterTextOptions {
  novelTitle: string;
  volumeTitle: string | null;
  index: number;
  isCurrent: boolean;
  /** 当前章节的光标位置；为 null 时不插入光标标记 */
  cursorOffset?: number | null;
  /** 检索命中原因，例如「命中：林雨、旧码头」 */
  reason?: string;
}

/** 一章正文原文（第 6、7 层共用格式） */
export function formatChapterText(chapter: AiContextChapter, options: ChapterTextOptions): string {
  const label = `《${options.novelTitle}》 > ${options.volumeTitle ? `${options.volumeTitle} > ` : ""}${chapterNumberLabel(options.index, chapter.title)}`;
  const marks = `${options.isCurrent ? CURRENT_MARK : ""}${options.reason ? `（${options.reason}）` : ""}`;
  const body =
    options.cursorOffset != null
      ? insertCursorMark(chapter.content, options.cursorOffset)
      : chapter.content.trim()
        ? chapter.content
        : EMPTY_CHAPTER_TEXT;
  return [`【${label} 开始】${marks}`, body, `【${label} 结束】`].join("\n");
}

export interface NoteNames {
  novelTitle: (id: string | null) => string | null;
  chapterTitle: (id: string | null) => string | null;
}

function localDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 第 3 层：作者交代事项清单，每次都完整发送，压缩时不改写 */
export function formatAuthorNotes(notes: AuthorNote[], names: NoteNames): string {
  const lines = ["【作者交代事项清单】（作者明确交代过的要求和伏笔，必须遵守）"];
  if (notes.length === 0) {
    lines.push("暂无。");
    return lines.join("\n");
  }
  notes.forEach((note, index) => {
    const novel = names.novelTitle(note.novelId);
    const chapter = names.chapterTitle(note.chapterId);
    const where = [novel ? `《${novel}》` : null, chapter ? `「${chapter}」` : null]
      .filter(Boolean)
      .join("");
    const status = note.status === "open" ? "【未回收】" : "【已回收】";
    const quote = note.originalQuote.trim() ? ` ——作者原话：「${note.originalQuote.trim()}」` : "";
    const date = localDate(note.createdAt);
    const target = note.status === "open" ? names.chapterTitle(note.targetChapterId) : null;
    const due = target ? `（计划在「${target}」回收）` : "";
    lines.push(
      `${index + 1}. ${status}${where ? `（${where}）` : ""}${note.content.trim()}${due}${quote}${date ? `（${date} 记录）` : ""}`,
    );
  });
  return lines.join("\n");
}

/** 第 2 层：核心记忆 */
export function formatCoreMemory(content: string): string {
  return [
    "【核心记忆】（之前对话压缩整理出的长期记忆）",
    content.trim() || "暂无。对话变长后会自动压缩生成，作者也可以在「记忆」面板里手动填写。",
  ].join("\n");
}
