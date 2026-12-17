import { WPM_CHARS_PER_WORD } from "../../../shared/constants";
import { TYPING_RESULT_DECIMALS } from "../constants";
import type { CharStatus, TypingMetrics } from "../types";

const MS_PER_MINUTE = 60_000;

function round(value: number): number {
  const factor = 10 ** TYPING_RESULT_DECIMALS;
  return Math.round(value * factor) / factor;
}

/**
 * §6.1.6：WPM = (输入的字符数 / 5) / 用时分钟数，1 个 word = 5 个字符（含空格、换行）。
 * 用时按毫秒计算，不取整到秒（§16.4 用时极短）；用时为 0 时（只有 1 个字符，首字符即末字符）
 * 没有可计算的速度，返回 null，不除以 0。
 */
export function calculateWpm(charCount: number, durationMs: number): number | null {
  if (durationMs <= 0) return null;
  return round(charCount / WPM_CHARS_PER_WORD / (durationMs / MS_PER_MINUTE));
}

/** §6.1.6：Net WPM = ((输入字符数 - 错误字符数) / 5) / 用时分钟数，最低为 0 */
export function calculateNetWpm(
  charCount: number,
  errorCount: number,
  durationMs: number,
): number | null {
  const wpm = calculateWpm(Math.max(0, charCount - errorCount), durationMs);
  return wpm === null ? null : Math.max(0, wpm);
}

/** §6.1.6 / §16.1：准确率 = 正确字符数 / 预设内容字符数 × 100%，按位置逐字符、区分大小写 */
export function calculateAccuracy(correctCount: number, targetLength: number): number {
  if (targetLength <= 0) return 0;
  return round((correctCount / targetLength) * 100);
}

/** 按位置逐字符比较；typed 比 target 长的部分不计（只能追加到末尾，正常不会出现） */
export function countCorrect(target: string, typed: string): number {
  let correct = 0;
  const length = Math.min(target.length, typed.length);
  for (let i = 0; i < length; i += 1) {
    if (typed[i] === target[i]) correct += 1;
  }
  return correct;
}

/**
 * 结束时的统计。结束条件是输入长度达到预设长度（§6.1.5），
 * 所以「输入的字符数」= 预设内容长度，错误数 = 预设长度 - 正确数。
 */
export function computeTypingMetrics(params: {
  target: string;
  typed: string;
  durationMs: number;
  backspaceCount: number;
}): TypingMetrics {
  const charCount = params.target.length;
  const correctCount = countCorrect(params.target, params.typed);
  const errorCount = charCount - correctCount;
  const durationMs = Math.max(0, Math.round(params.durationMs));
  return {
    charCount,
    correctCount,
    errorCount,
    wpm: calculateWpm(charCount, durationMs),
    netWpm: calculateNetWpm(charCount, errorCount, durationMs),
    accuracy: calculateAccuracy(correctCount, charCount),
    backspaceCount: params.backspaceCount,
    durationMs,
  };
}

/** 测试中的实时速度：按已输入的字符数计算（仅在设置打开时显示） */
export function calculateLiveWpm(typedLength: number, elapsedMs: number): number | null {
  return calculateWpm(typedLength, elapsedMs);
}

/** 预设文本每个位置的显示状态（§6.1.2） */
export function charStatusAt(target: string, typed: string, index: number): CharStatus {
  if (index < typed.length) return typed[index] === target[index] ? "correct" : "error";
  if (index === typed.length) return "current";
  return "pending";
}

/** 用时显示：不足 1 分钟显示「12.3 秒」，否则「2 分 05 秒」 */
export function formatDuration(durationMs: number): string {
  const totalSeconds = durationMs / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes} 分 ${String(seconds).padStart(2, "0")} 秒`;
}

export function formatWpm(wpm: number | null): string {
  return wpm === null ? "—" : wpm.toFixed(TYPING_RESULT_DECIMALS);
}
