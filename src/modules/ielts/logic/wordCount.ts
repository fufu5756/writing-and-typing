import { MIN_WORDS } from "../constants";
import type { IeltsTaskType } from "../types";

/**
 * §16.1：以空白分隔的连续字符为一个单词；连字符单词（well-known）算 1 个。
 * 只由标点组成的片段（如单独的「-」「—」）不算单词。
 */
export function countEnglishWords(text: string): number {
  let count = 0;
  for (const token of text.split(/\s+/)) {
    if (/[\p{L}\p{N}]/u.test(token)) count += 1;
  }
  return count;
}

export interface WordGoal {
  min: number;
  remaining: number;
  reached: boolean;
}

export function wordGoal(taskType: IeltsTaskType, words: number): WordGoal {
  const min = MIN_WORDS[taskType];
  return { min, remaining: Math.max(0, min - words), reached: words >= min };
}
