import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { getDatabase } from "../../../shared/db/client";
import { parseErrorLog } from "../data/typingResultRepository";
import type { TypingMetrics, TypingTestResult } from "../types";
import {
  buildTrendPoints,
  deletePreset,
  deletePresetForever,
  getEnglishStatLabel,
  listDeletedPresets,
  listPresets,
  listTestResults,
  loadTypingDraft,
  loadTypingPrefs,
  parseTypingPrefs,
  purgeExpiredPresets,
  renamePreset,
  restorePreset,
  savePresetAsTemplate,
  saveTestResult,
  saveTypingDraft,
  saveTypingPrefs,
} from "./typingService";

const metrics = (wpm: number | null): TypingMetrics => ({
  charCount: 50,
  correctCount: 48,
  errorCount: 2,
  wpm,
  netWpm: wpm === null ? null : wpm - 1,
  accuracy: 96,
  backspaceCount: 4,
  durationMs: 12_000,
});

beforeEach(async () => {
  await useFreshTestDatabase();
});
afterEach(() => setDatabaseForTests(null));

describe("test templates", () => {
  it("saves, renames and lists templates newest first", async () => {
    const first = await savePresetAsTemplate("  Fox  ", "The quick brown fox");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await savePresetAsTemplate("", "Lorem ipsum");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await renamePreset(first.id, "Pangram");
    const presets = await listPresets();
    expect(presets.map((p) => p.name)).toEqual(["Pangram", "未命名模板"]);
  });

  it("deleting moves a template to recently deleted, and it can be restored", async () => {
    const preset = await savePresetAsTemplate("A", "abc");
    await deletePreset(preset.id);
    expect(await listPresets()).toEqual([]);
    expect((await listDeletedPresets()).map((p) => p.id)).toEqual([preset.id]);
    await restorePreset(preset.id);
    expect((await listPresets()).map((p) => p.id)).toEqual([preset.id]);
  });

  it("purges templates deleted more than 30 days ago, keeping newer ones", async () => {
    const old = await savePresetAsTemplate("old", "x");
    const recent = await savePresetAsTemplate("recent", "y");
    await deletePreset(old.id);
    await deletePreset(recent.id);
    const in31Days = new Date(Date.now() + 31 * 86_400_000);
    expect(await purgeExpiredPresets(new Date(Date.now() + 10 * 86_400_000))).toBe(0);
    expect(await purgeExpiredPresets(in31Days)).toBe(2);
    expect(await listDeletedPresets()).toEqual([]);
  });

  it("deleting forever removes it at once", async () => {
    const preset = await savePresetAsTemplate("A", "abc");
    await deletePreset(preset.id);
    await deletePresetForever(preset.id);
    expect(await listDeletedPresets()).toEqual([]);
  });
});

describe("test results (§6.1.8)", () => {
  it("saves each result with the full content and keeps it after the template is deleted", async () => {
    const preset = await savePresetAsTemplate("A", "abc");
    await saveTestResult({
      presetId: preset.id,
      content: "abc",
      metrics: metrics(42.5),
      errorLog: [],
    });
    await deletePresetForever(preset.id);
    const [saved] = await listTestResults();
    expect(saved).toMatchObject({
      presetId: preset.id,
      contentSnapshot: "abc",
      wpm: 42.5,
      netWpm: 41.5,
      accuracy: 96,
      backspaceCount: 4,
      durationMs: 12_000,
      charCount: 50,
      errorCount: 2,
      correctCount: 48,
    });
  });

  it("stores a test without a computable speed", async () => {
    await saveTestResult({ presetId: null, content: "a", metrics: metrics(null), errorLog: [] });
    const [saved] = await listTestResults();
    expect(saved?.wpm).toBeNull();
    expect(saved?.netWpm).toBeNull();
  });

  it("shows the latest WPM and the count on the home card", async () => {
    expect(await getEnglishStatLabel()).toBe("暂无测试记录");
    await saveTestResult({ presetId: null, content: "a", metrics: metrics(30), errorLog: [] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveTestResult({ presetId: null, content: "b", metrics: metrics(55.25), errorLog: [] });
    expect(await getEnglishStatLabel()).toBe("最近 55.3 WPM · 共 2 次");
  });

  it("the home card skips a newer 1-character test that has no speed", async () => {
    await saveTestResult({ presetId: null, content: "a", metrics: metrics(null), errorLog: [] });
    expect(await getEnglishStatLabel()).toBe("共 1 次测试");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveTestResult({ presetId: null, content: "b", metrics: metrics(40), errorLog: [] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveTestResult({ presetId: null, content: "c", metrics: metrics(null), errorLog: [] });
    expect(await getEnglishStatLabel()).toBe("最近 40.0 WPM · 共 3 次");
  });

  it("builds trend points oldest to newest, skipping tests without a speed", () => {
    const result = (wpm: number | null, createdAt: string): TypingTestResult => ({
      ...metrics(wpm),
      id: createdAt,
      presetId: null,
      contentSnapshot: "x",
      errorLog: [],
      createdAt,
    });
    const newestFirst = [result(50, "3"), result(null, "2"), result(40, "1"), result(30, "0")];
    expect(buildTrendPoints(newestFirst, 2).map((p) => p.createdAt)).toEqual(["1", "3"]);
  });
});

describe("error log (recorded for §6.1.9, phase 8)", () => {
  it("saves the error events with the result and reads them back in order", async () => {
    const errorLog = [
      { position: 2, expected: "c", typed: "x", offsetMs: 310 },
      { position: 2, expected: "c", typed: "v", offsetMs: 900 },
    ];
    await saveTestResult({ presetId: null, content: "abc", metrics: metrics(20), errorLog });
    const [saved] = await listTestResults();
    expect(saved?.errorLog).toEqual(errorLog);
  });

  it("a test without mistakes stores an empty list; older records without a log read as null", async () => {
    await saveTestResult({ presetId: null, content: "a", metrics: metrics(20), errorLog: [] });
    const db = await getDatabase();
    await db.execute(
      `INSERT INTO typing_test_results (id, preset_id, content_snapshot, char_count, error_count,
        wpm, net_wpm, accuracy, backspace_count, duration_ms, created_at)
       VALUES ('old', NULL, 'b', 1, 0, 10, 10, 100, 0, 1000, '2000-01-01T00:00:00.000Z')`,
    );
    const results = await listTestResults();
    expect(results.map((r) => r.errorLog)).toEqual([[], null]);
  });

  it("treats a damaged log as missing and drops malformed entries", () => {
    expect(parseErrorLog("not json")).toBeNull();
    expect(parseErrorLog('{"a":1}')).toBeNull();
    expect(
      parseErrorLog('[{"position":0,"expected":"a","typed":"s","offsetMs":0},{"position":"x"}]'),
    ).toEqual([{ position: 0, expected: "a", typed: "s", offsetMs: 0 }]);
  });
});

describe("prefs and draft", () => {
  it("defaults to showing the timer and hiding live WPM (§6.1.2)", async () => {
    expect(await loadTypingPrefs()).toEqual({ showTimer: true, showLiveWpm: false });
    await saveTypingPrefs({ showTimer: false, showLiveWpm: true });
    expect(await loadTypingPrefs()).toEqual({ showTimer: false, showLiveWpm: true });
  });

  it("falls back to defaults for broken prefs", () => {
    expect(parseTypingPrefs("{oops")).toEqual({ showTimer: true, showLiveWpm: false });
    expect(parseTypingPrefs('{"showTimer":"yes"}').showTimer).toBe(true);
  });

  it("keeps the unstarted preset text between visits", async () => {
    expect(await loadTypingDraft()).toEqual({ content: "", presetId: null });
    await saveTypingDraft({ content: "draft text", presetId: "p1" });
    expect(await loadTypingDraft()).toEqual({ content: "draft text", presetId: "p1" });
  });
});
