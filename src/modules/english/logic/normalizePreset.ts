import { convertSpecialWhitespace, normalizeLineBreaks } from "./presetCheck";

/**
 * 「一键规范化」（阶段 9）：把从网页复制来的英文收成键盘能直接打的 ASCII。
 * 弯引号改成直引号，破折号和全角标点改成半角，特殊空白改成普通空格，
 * 连续三个以上的换行收成一个空行。不改动已经规范的字母、数字和半角标点。
 */

const CURLY_SINGLE = /[\u2018\u2019\u201a\u201b\u2032\u00b4\u02bc]/g;
const CURLY_DOUBLE = /[\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb]/g;
/** 连字符、短横、长横都收成键盘上的减号；两个以上连续长横仍是两个减号，避免变成一串 */
const DASHES = /[\u2010-\u2015\u2212]/g;
const ELLIPSIS = /\u2026/g;
/** 全角 ASCII（U+FF01–U+FF5E）对应半角，差 0xFEE0 */
const FULLWIDTH_START = 0xff01;
const FULLWIDTH_END = 0xff5e;
const FULLWIDTH_OFFSET = 0xfee0;

const CJK_PUNCT: Record<string, string> = {
  "\u3001": ",",
  "\u3002": ".",
  "\u300c": '"',
  "\u300d": '"',
  "\u300e": '"',
  "\u300f": '"',
  "\u3010": "[",
  "\u3011": "]",
  "\u30fb": ".",
};

function toHalfWidth(char: string): string {
  const code = char.charCodeAt(0);
  if (code >= FULLWIDTH_START && code <= FULLWIDTH_END) {
    return String.fromCharCode(code - FULLWIDTH_OFFSET);
  }
  return CJK_PUNCT[char] ?? char;
}

/** 行尾空白去掉；三个及以上连续换行收成两个（中间留一个空行） */
function collapseBlankLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

export function normalizePreset(raw: string): string {
  const lines = normalizeLineBreaks(raw);
  const spaced = convertSpecialWhitespace(lines);
  const quoted = spaced
    .replace(CURLY_SINGLE, "'")
    .replace(CURLY_DOUBLE, '"')
    .replace(DASHES, "-")
    .replace(ELLIPSIS, "...");
  const half = [...quoted].map(toHalfWidth).join("");
  return collapseBlankLines(half);
}

/** 规范化前后是否有变化，按钮可以据此提示「没有需要改的地方」 */
export function presetNeedsNormalize(raw: string): boolean {
  return normalizePreset(raw) !== raw;
}
