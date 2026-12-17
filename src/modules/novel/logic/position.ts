import { CURSOR_CONTEXT_AFTER, CURSOR_CONTEXT_BEFORE } from "../../../shared/constants";
import { countNovelChars } from "./wordCount";

/** §5.5.2a：光标在正文中的位置标记 */
export const CURSOR_MARK = "【▼作者当前光标】";
export const EMPTY_CHAPTER_TEXT = "（本章暂无内容）";

/** 编辑器最后一次记录的光标和选区（失焦后保留，拼音组合中不更新） */
export interface EditorCursor {
  chapterId: string;
  anchor: number;
  head: number;
}

export interface PositionInput {
  novelTitle: string;
  volumeTitle: string | null;
  /** 章节在目录中的序号（从 0 开始） */
  chapterIndex: number;
  chapterTitle: string;
  content: string;
  anchor: number;
  head: number;
}

export interface PositionSnapshot {
  /** 附在请求里的「作者当前位置」 */
  text: string;
  /** 附带的光标附近原文在正文中的范围（用于在编辑器里短暂标出） */
  nearbyFrom: number;
  nearbyTo: number;
  /** 光标所在位置（选中时为选区末尾） */
  cursorOffset: number;
  selectedText: string;
  /** 输入框上方的「AI 当前关注」 */
  focusLabel: string;
}

function clampOffset(offset: number, length: number): number {
  if (!Number.isFinite(offset)) return 0;
  return Math.min(Math.max(Math.trunc(offset), 0), length);
}

/** 段落按换行划分，空行不算一段；光标在空行上时算作下一段 */
export function paragraphIndexAt(content: string, offset: number): number {
  const before = content.slice(0, clampOffset(offset, content.length));
  const lines = before.split("\n");
  lines.pop();
  return lines.filter((line) => line.trim().length > 0).length + 1;
}

export function chapterNumberLabel(index: number, title: string): string {
  return `第${index + 1}章「${title}」`;
}

export function locationLabel(input: PositionInput, paragraph: number): string {
  const parts = [`《${input.novelTitle}》`];
  if (input.volumeTitle) parts.push(input.volumeTitle);
  parts.push(chapterNumberLabel(input.chapterIndex, input.chapterTitle));
  parts.push(`第 ${paragraph} 段`);
  return parts.join(" > ");
}

/** 在正文的光标处插入标记（全文和附近原文共用，保证两处对得上） */
export function insertCursorMark(content: string, offset: number): string {
  if (!content.trim()) return `${EMPTY_CHAPTER_TEXT}${CURSOR_MARK}`;
  const at = clampOffset(offset, content.length);
  return `${content.slice(0, at)}${CURSOR_MARK}${content.slice(at)}`;
}

export function buildPositionSnapshot(input: PositionInput): PositionSnapshot {
  const length = input.content.length;
  const anchor = clampOffset(input.anchor, length);
  const head = clampOffset(input.head, length);
  const from = Math.min(anchor, head);
  const to = Math.max(anchor, head);
  const selectedText = input.content.slice(from, to);
  const hasSelection = selectedText.trim().length > 0;
  // 有选区时把标记放在选区末尾，避免拆开选中的文字
  const cursorOffset = hasSelection ? to : head;
  const paragraph = paragraphIndexAt(input.content, cursorOffset);
  const nearbyFrom = Math.max(0, cursorOffset - CURSOR_CONTEXT_BEFORE);
  const nearbyTo = Math.min(length, cursorOffset + CURSOR_CONTEXT_AFTER);
  const location = locationLabel(input, paragraph);

  const nearby = input.content.trim()
    ? `${nearbyFrom > 0 ? "……" : ""}${input.content.slice(nearbyFrom, cursorOffset)}${CURSOR_MARK}${input.content.slice(cursorOffset, nearbyTo)}${nearbyTo < length ? "……" : ""}`
    : `${EMPTY_CHAPTER_TEXT}${CURSOR_MARK}`;

  const lines = [
    "【作者当前位置】",
    location,
    "【光标附近原文开始】",
    nearby,
    "【光标附近原文结束】",
  ];
  if (hasSelection) {
    lines.push(
      "【作者选中的文字】",
      selectedText,
      "【选中结束】",
      "作者的问题优先针对这段选中的文字。",
    );
  }

  const chapter = chapterNumberLabel(input.chapterIndex, input.chapterTitle);
  const focusLabel = hasSelection
    ? `AI 当前关注：${chapter} · 已选中 ${countNovelChars(selectedText)} 字`
    : `AI 当前关注：${chapter} · 第${paragraph}段 · 光标处`;

  return {
    text: lines.join("\n"),
    nearbyFrom,
    nearbyTo,
    cursorOffset,
    selectedText: hasSelection ? selectedText : "",
    focusLabel,
  };
}
