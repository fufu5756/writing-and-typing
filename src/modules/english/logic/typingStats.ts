import type { TypingErrorEvent, TypingMetrics } from "../types";

/**
 * 错键统计和成绩对比（计划书 §6.1.9）。错键按「应该打的字符」统计，
 * 数据来自逐次打错的记录，包括之后被 Backspace 删掉重打的错误。只做统计，不生成练习。
 */
export const TOP_MISTYPED_IN_RESULT = 5;
export const TOP_MISTYPED_IN_HISTORY = 10;

export interface MistypedChar {
  expected: string;
  count: number;
  /** 最常被打成的字符 */
  mostTypedAs: string;
}

export function topMistypedChars(
  logs: ReadonlyArray<readonly TypingErrorEvent[] | null>,
  limit: number,
): MistypedChar[] {
  const byExpected = new Map<
    string,
    { count: number; typed: Map<string, number>; first: number }
  >();
  let order = 0;
  for (const log of logs) {
    for (const event of log ?? []) {
      const entry = byExpected.get(event.expected) ?? {
        count: 0,
        typed: new Map<string, number>(),
        first: order++,
      };
      entry.count += 1;
      entry.typed.set(event.typed, (entry.typed.get(event.typed) ?? 0) + 1);
      byExpected.set(event.expected, entry);
    }
  }
  return [...byExpected.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].first - b[1].first)
    .slice(0, limit)
    .map(([expected, entry]) => {
      let mostTypedAs = "";
      let best = 0;
      for (const [typed, count] of entry.typed) {
        if (count > best) {
          best = count;
          mostTypedAs = typed;
        }
      }
      return { expected, count: entry.count, mostTypedAs };
    });
}

/** 空格、换行等看不见的字符换成文字 */
export function displayChar(char: string): string {
  if (char === " ") return "空格";
  if (char === "\n") return "换行";
  if (char === "\t") return "Tab";
  return char;
}

export interface ComparisonBase {
  previous: { wpm: number | null; accuracy: number };
  bestWpm: number | null;
  bestAccuracy: number;
}

export interface MetricDelta {
  /** 本次减去对比对象；对比对象没有速度时为 null */
  wpm: number | null;
  accuracy: number;
}

export interface Comparison {
  vsPrevious: MetricDelta;
  vsBest: MetricDelta;
}

export function compareResult(
  current: TypingMetrics,
  base: ComparisonBase | null,
): Comparison | null {
  if (!base) return null;
  const wpmDelta = (other: number | null) =>
    current.wpm === null || other === null ? null : current.wpm - other;
  return {
    vsPrevious: {
      wpm: wpmDelta(base.previous.wpm),
      accuracy: current.accuracy - base.previous.accuracy,
    },
    vsBest: { wpm: wpmDelta(base.bestWpm), accuracy: current.accuracy - base.bestAccuracy },
  };
}

/** 「高了 3.2」「低了 1.0」「持平」；保留一位小数后为 0 算持平 */
export function describeDelta(
  delta: number,
  unit = "",
): { text: string; trend: "up" | "down" | "same" } {
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return { text: "持平", trend: "same" };
  const amount = `${Math.abs(rounded).toFixed(1)}${unit}`;
  return rounded > 0
    ? { text: `高了 ${amount}`, trend: "up" }
    : { text: `低了 ${amount}`, trend: "down" };
}
