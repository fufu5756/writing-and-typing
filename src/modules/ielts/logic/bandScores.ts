import { BAND_MAX, BAND_MIN, BAND_STEP } from "../constants";
import type { BandScores } from "../types";

/** 要求 AI 在评分回复末尾输出的一行（程序据此记录分数，§7.5 第 3 条） */
export const SCORE_LINE_TAG = "【评分】";
export const SCORE_LINE_EXAMPLE = `${SCORE_LINE_TAG}总分=6.5；TR=6；CC=6.5；LR=6；GRA=6.5`;

function toBand(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < BAND_MIN || value > BAND_MAX) return null;
  return Math.round(value / BAND_STEP) * BAND_STEP;
}

/** 雅思总分：四项平均后取最近的 0.5（.25 进到 .5，.75 进到下一个整数） */
export function overallFromComponents(components: number[]): number {
  const mean = components.reduce((a, b) => a + b, 0) / components.length;
  return Math.floor(mean * 2 + 0.5) / 2;
}

const KEY_PATTERNS: Array<[keyof BandScores, RegExp]> = [
  ["overall", /(?:总分|overall)\s*[=:：]\s*(\d+(?:\.\d+)?)/i],
  ["taskResponse", /\b(?:TR|TA)\s*[=:：]\s*(\d+(?:\.\d+)?)/i],
  ["coherenceCohesion", /\bCC\s*[=:：]\s*(\d+(?:\.\d+)?)/i],
  ["lexicalResource", /\bLR\s*[=:：]\s*(\d+(?:\.\d+)?)/i],
  ["grammaticalRange", /\bGRA\s*[=:：]\s*(\d+(?:\.\d+)?)/i],
];

/**
 * 从 AI 回复里读出分数：优先读最后一行【评分】；没有这一行时读「预估总分：6.5」这类写法（只得到总分）。
 * 读不出合法总分时返回 null，不记录。
 */
export function parseBandScores(reply: string): BandScores | null {
  const lines = reply.split("\n").filter((line) => line.includes(SCORE_LINE_TAG));
  const line = lines.at(-1);
  if (line) {
    const values = Object.fromEntries(
      KEY_PATTERNS.map(([key, pattern]) => [key, toBand(pattern.exec(line)?.[1])]),
    ) as Record<keyof BandScores, number | null>;
    const components = [
      values.taskResponse,
      values.coherenceCohesion,
      values.lexicalResource,
      values.grammaticalRange,
    ];
    const overall =
      values.overall ??
      (components.every((v) => v !== null) ? overallFromComponents(components as number[]) : null);
    if (overall !== null) {
      return {
        overall,
        taskResponse: values.taskResponse,
        coherenceCohesion: values.coherenceCohesion,
        lexicalResource: values.lexicalResource,
        grammaticalRange: values.grammaticalRange,
      };
    }
  }
  const fallback = /预估总分[^\d\n]{0,12}(\d(?:\.\d)?)/.exec(reply);
  const overall = toBand(fallback?.[1]);
  return overall === null
    ? null
    : {
        overall,
        taskResponse: null,
        coherenceCohesion: null,
        lexicalResource: null,
        grammaticalRange: null,
      };
}

export function formatBand(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}
