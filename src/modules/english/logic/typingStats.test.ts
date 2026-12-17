import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import type { TypingErrorEvent, TypingMetrics } from "../types";
import { loadComparisonBase, saveTestResult } from "./typingService";
import { compareResult, describeDelta, displayChar, topMistypedChars } from "./typingStats";

const miss = (expected: string, typed: string, position = 0): TypingErrorEvent => ({
  position,
  expected,
  typed,
  offsetMs: 0,
});

const metrics = (wpm: number | null, accuracy: number): TypingMetrics => ({
  charCount: 50,
  correctCount: 48,
  errorCount: 2,
  wpm,
  netWpm: wpm,
  accuracy,
  backspaceCount: 0,
  durationMs: 10_000,
});

describe("topMistypedChars (§6.1.9)", () => {
  it("counts every miss, including ones later fixed with Backspace, by expected character", () => {
    // 同一位置打错两次（第一次被退格删掉）都要算
    const log = [
      miss("e", "r", 3),
      miss("e", "w", 3),
      miss("e", "r", 9),
      miss(" ", "n"),
      miss("t", "y"),
    ];
    expect(topMistypedChars([log], 2)).toEqual([
      { expected: "e", count: 3, mostTypedAs: "r" },
      { expected: " ", count: 1, mostTypedAs: "n" },
    ]);
  });

  it("adds up several tests and skips tests without a log", () => {
    const top = topMistypedChars([[miss("a", "s")], null, [miss("a", "q"), miss("b", "v")]], 10);
    expect(top.map((t) => [t.expected, t.count])).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
    expect(topMistypedChars([], 5)).toEqual([]);
  });

  it("names invisible characters", () => {
    expect(displayChar(" ")).toBe("空格");
    expect(displayChar("\n")).toBe("换行");
    expect(displayChar("Q")).toBe("Q");
  });
});

describe("score comparison (§6.1.9)", () => {
  it("shows nothing for the first test", () => {
    expect(compareResult(metrics(40, 95), null)).toBeNull();
  });

  it("compares with the previous test and the best ever", () => {
    const result = compareResult(metrics(42, 95), {
      previous: { wpm: 40, accuracy: 97 },
      bestWpm: 50,
      bestAccuracy: 99,
    });
    expect(result).toEqual({
      vsPrevious: { wpm: 2, accuracy: -2 },
      vsBest: { wpm: -8, accuracy: -4 },
    });
    expect(
      compareResult(metrics(null, 100), {
        previous: { wpm: 40, accuracy: 97 },
        bestWpm: 40,
        bestAccuracy: 97,
      })?.vsPrevious.wpm,
    ).toBeNull();
  });

  it("describes the change in words", () => {
    expect(describeDelta(3.24)).toEqual({ text: "高了 3.2", trend: "up" });
    expect(describeDelta(-1, "%")).toEqual({ text: "低了 1.0%", trend: "down" });
    expect(describeDelta(0.04)).toEqual({ text: "持平", trend: "same" });
  });
});

describe("loadComparisonBase", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });
  afterEach(() => setDatabaseForTests(null));

  it("reads the latest test and the best scores from saved results", async () => {
    expect(await loadComparisonBase()).toBeNull();
    const save = (m: TypingMetrics) =>
      saveTestResult({ presetId: null, content: "abc", metrics: m, errorLog: [] });
    await save(metrics(55, 92));
    await new Promise((r) => setTimeout(r, 5));
    await save(metrics(48, 99));
    await new Promise((r) => setTimeout(r, 5));
    await save(metrics(null, 90));
    expect(await loadComparisonBase()).toEqual({
      previous: { wpm: null, accuracy: 90 },
      bestWpm: 55,
      bestAccuracy: 99,
    });
  });
});
