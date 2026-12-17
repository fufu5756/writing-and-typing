import { describe, expect, it } from "vitest";
import {
  calculateAccuracy,
  calculateNetWpm,
  calculateWpm,
  charStatusAt,
  computeTypingMetrics,
  formatDuration,
  formatWpm,
} from "./typingMetrics";

describe("WPM (§6.1.6: 5 characters = 1 word)", () => {
  it("divides characters by 5 and by minutes", () => {
    // 250 个字符 = 50 词，用时 1 分钟
    expect(calculateWpm(250, 60_000)).toBe(50);
    // 100 个字符 = 20 词，用时 30 秒
    expect(calculateWpm(100, 30_000)).toBe(40);
  });

  it("keeps one decimal place", () => {
    expect(calculateWpm(43, 60_000)).toBe(8.6);
    expect(calculateWpm(10, 7_000)).toBe(17.1);
  });

  it("uses real milliseconds for sub-second tests instead of rounding to seconds (§16.4)", () => {
    // 2 个字符、用时 150 毫秒：(2/5) / (0.15/60) = 160
    expect(calculateWpm(2, 150)).toBe(160);
  });

  it("returns no speed instead of dividing by zero when the duration is 0", () => {
    expect(calculateWpm(1, 0)).toBeNull();
    expect(calculateNetWpm(1, 0, 0)).toBeNull();
  });
});

describe("Net WPM", () => {
  it("subtracts wrong characters before converting to words", () => {
    // (250 - 25) / 5 = 45 词，1 分钟
    expect(calculateNetWpm(250, 25, 60_000)).toBe(45);
  });

  it("never goes below 0", () => {
    expect(calculateNetWpm(10, 10, 60_000)).toBe(0);
    expect(calculateNetWpm(10, 15, 60_000)).toBe(0);
  });
});

describe("accuracy (§16.1: position by position, case-sensitive)", () => {
  it("is correct characters over preset length", () => {
    expect(calculateAccuracy(9, 10)).toBe(90);
    expect(calculateAccuracy(2, 3)).toBe(66.7);
    expect(calculateAccuracy(0, 0)).toBe(0);
  });

  it("treats case and curly quotes as different characters", () => {
    const metrics = computeTypingMetrics({
      target: "It’s Ok",
      typed: "It's ok",
      durationMs: 60_000,
      backspaceCount: 0,
    });
    expect(metrics.correctCount).toBe(5);
    expect(metrics.errorCount).toBe(2);
    expect(metrics.accuracy).toBe(71.4);
  });
});

describe("computeTypingMetrics", () => {
  it("uses the preset length as the typed character count (test ends at the last character)", () => {
    const metrics = computeTypingMetrics({
      target: "hello world",
      typed: "hello wprld",
      durationMs: 6_000,
      backspaceCount: 3,
    });
    expect(metrics).toEqual({
      charCount: 11,
      correctCount: 10,
      errorCount: 1,
      wpm: 22,
      netWpm: 20,
      accuracy: 90.9,
      backspaceCount: 3,
      durationMs: 6_000,
    });
  });

  it("counts Enter as one character", () => {
    const metrics = computeTypingMetrics({
      target: "ab\ncd",
      typed: "ab\ncd",
      durationMs: 60_000,
      backspaceCount: 0,
    });
    expect(metrics.charCount).toBe(5);
    expect(metrics.wpm).toBe(1);
  });
});

describe("display helpers", () => {
  it("marks each preset position as correct, error, current or pending", () => {
    const statuses = [0, 1, 2, 3].map((i) => charStatusAt("abcd", "ax", i));
    expect(statuses).toEqual(["correct", "error", "current", "pending"]);
  });

  it("formats durations and missing speeds", () => {
    expect(formatDuration(12_345)).toBe("12.3 秒");
    expect(formatDuration(125_000)).toBe("2 分 05 秒");
    expect(formatWpm(null)).toBe("—");
    expect(formatWpm(52)).toBe("52.0");
  });
});
