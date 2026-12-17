/**
 * 横线本的版面计算（计划书 §6.2、§10、§16.4）。纯函数，不依赖界面。
 *
 * 要点：行高等于横线间距，横线画在每行文字的基线上。基线在行内的位置由字体决定，
 * 界面在字体加载后实测（见 RuledPage），这里只负责把实测值换算成横线背景的位置。
 * 横线是按行高重复的背景，与宽度无关，所以窗口变宽变窄、文字重新换行后仍然对齐。
 */
import { PAPER_BOTTOM_BLANK_LINES, PAPER_TOP_BLANK_LINES, RULE_THICKNESS_PX } from "../constants";
import type { PaperFont, PaperSize } from "../types";

export interface PaperFontOption {
  id: PaperFont;
  label: string;
  /** CSS font-family；手写体由 @fontsource 打包到本地 */
  family: string;
  /** 字号与行高之比：Caveat 字形偏小，等宽字体偏宽 */
  sizeRatio: number;
}

export const PAPER_FONTS: readonly PaperFontOption[] = [
  { id: "patrick", label: "手写体 Patrick Hand", family: '"Patrick Hand"', sizeRatio: 0.6 },
  { id: "caveat", label: "手写体 Caveat", family: '"Caveat"', sizeRatio: 0.72 },
  { id: "mono", label: "等宽字体", family: "var(--font-typing-mono)", sizeRatio: 0.5 },
];

export interface PaperSizeOption {
  id: PaperSize;
  label: string;
  /** 横线间距 = 行高（px） */
  lineHeight: number;
}

export const PAPER_SIZES: readonly PaperSizeOption[] = [
  { id: "small", label: "小", lineHeight: 32 },
  { id: "medium", label: "中", lineHeight: 40 },
  { id: "large", label: "大", lineHeight: 48 },
];

export const DEFAULT_PAPER_FONT: PaperFont = "patrick";
export const DEFAULT_PAPER_SIZE: PaperSize = "medium";

export interface PaperTypography {
  family: string;
  fontSize: number;
  lineHeight: number;
  paddingTop: number;
  paddingBottom: number;
}

export function fontOption(font: PaperFont): PaperFontOption {
  return PAPER_FONTS.find((f) => f.id === font) ?? PAPER_FONTS[0]!;
}

export function sizeOption(size: PaperSize): PaperSizeOption {
  return PAPER_SIZES.find((s) => s.id === size) ?? PAPER_SIZES[1]!;
}

export function paperTypography(font: PaperFont, size: PaperSize): PaperTypography {
  const f = fontOption(font);
  const { lineHeight } = sizeOption(size);
  return {
    family: f.family,
    fontSize: Math.round(lineHeight * f.sizeRatio),
    lineHeight,
    // 上下留白都是整行，横线间距不被打断
    paddingTop: lineHeight * PAPER_TOP_BLANK_LINES,
    paddingBottom: lineHeight * PAPER_BOTTOM_BLANK_LINES,
  };
}

/**
 * 字体还没实测到时的估计：行内上下留白相等，基线约在字号的 80% 处。
 * 只在实测失败时使用（例如测试环境没有排版）。
 */
export function estimateBaseline(fontSize: number, lineHeight: number): number {
  return (lineHeight - fontSize) / 2 + fontSize * 0.8;
}

/**
 * 横线背景（每块高一个行高，线画在块的最底部）的纵向偏移，使每条线的上沿正好在该行文字的基线上：
 * 字母站在线上，g、p、y 等下伸部分越过横线，和在纸上写字一样。
 * @param baseline 一行之内，从行顶到基线的距离（实测或估计）
 */
export function ruleOffset(baseline: number, lineHeight: number, paddingTop: number): number {
  const firstRuleTop = Math.round(paddingTop + baseline);
  const raw = firstRuleTop - (lineHeight - RULE_THICKNESS_PX);
  return ((raw % lineHeight) + lineHeight) % lineHeight;
}
