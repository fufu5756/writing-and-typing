import { DEFAULT_CHAPTER_TITLE, DEFAULT_NOVEL_TITLE } from "../constants";

/** §16.4：小说、章节标题不允许为空 */
export function normalizeNovelTitle(title: string): string {
  return title.trim() || DEFAULT_NOVEL_TITLE;
}

export function normalizeChapterTitle(title: string): string {
  return title.trim() || DEFAULT_CHAPTER_TITLE;
}

const DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const UNITS = ["", "十", "百", "千"];

/** 1–9999 转中文数字：1→一，10→十，21→二十一，105→一百零五 */
export function toChineseNumber(value: number): string {
  if (!Number.isInteger(value) || value <= 0 || value > 9999) return String(value);
  const digits = String(value).split("").map(Number);
  let result = "";
  let pendingZero = false;
  digits.forEach((digit, index) => {
    const unit = UNITS[digits.length - 1 - index] ?? "";
    if (digit === 0) {
      pendingZero = result.length > 0;
      return;
    }
    if (pendingZero) result += DIGITS[0];
    pendingZero = false;
    result += (DIGITS[digit] ?? "") + unit;
  });
  // 「一十」读作「十」
  return result.startsWith("一十") ? result.slice(1) : result;
}

/** 新建章节默认标题：第一章、第二章…… */
export function defaultChapterTitle(position: number): string {
  return `第${toChineseNumber(position)}章`;
}
