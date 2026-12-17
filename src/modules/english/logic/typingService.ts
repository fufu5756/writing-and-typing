import { RECYCLE_BIN_RETENTION_DAYS } from "../../../shared/constants";
import { DEFAULT_PRESET_NAME, PRESET_NAME_MAX_LENGTH, TREND_CHART_MAX_POINTS } from "../constants";
import {
  deletePresetRow,
  insertPresetRow,
  listPresetRows,
  purgePresetsDeletedBefore,
  setPresetDeletedAt,
  updatePresetRow,
} from "../data/typingPresetRepository";
import {
  readEnglishSetting,
  TYPING_DRAFT_KEY,
  TYPING_PREFS_KEY,
  writeEnglishSetting,
} from "../data/typingPrefsRepository";
import {
  comparisonBaseRow,
  countResultRows,
  insertResultRow,
  latestResultRowWithSpeed,
  listResultRows,
} from "../data/typingResultRepository";
import type { ComparisonBase } from "./typingStats";
import type {
  TypingErrorEvent,
  TypingMetrics,
  TypingPreset,
  TypingPrefs,
  TypingTestResult,
} from "../types";

const DAY_MS = 86_400_000;

export const DEFAULT_TYPING_PREFS: TypingPrefs = { showTimer: true, showLiveWpm: false };

export function cleanPresetName(name: string): string {
  const trimmed = name.trim().slice(0, PRESET_NAME_MAX_LENGTH);
  return trimmed || DEFAULT_PRESET_NAME;
}

export function listPresets(): Promise<TypingPreset[]> {
  return listPresetRows(false);
}

export function listDeletedPresets(): Promise<TypingPreset[]> {
  return listPresetRows(true);
}

export function savePresetAsTemplate(name: string, content: string): Promise<TypingPreset> {
  return insertPresetRow(cleanPresetName(name), content);
}

export function renamePreset(id: string, name: string): Promise<void> {
  return updatePresetRow(id, { name: cleanPresetName(name) });
}

export function updatePresetContent(id: string, content: string): Promise<void> {
  return updatePresetRow(id, { content });
}

/** 删除先进「最近删除」（§16.1），可恢复；30 天后启动时清理 */
export function deletePreset(id: string): Promise<void> {
  return setPresetDeletedAt(id, new Date().toISOString());
}

export function restorePreset(id: string): Promise<void> {
  return setPresetDeletedAt(id, null);
}

export function deletePresetForever(id: string): Promise<void> {
  return deletePresetRow(id);
}

export function purgeExpiredPresets(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RECYCLE_BIN_RETENTION_DAYS * DAY_MS).toISOString();
  return purgePresetsDeletedBefore(cutoff);
}

/** §6.1.8：每次完成的测试都保存（含逐次打错的记录）；放弃的测试不调用这里 */
export function saveTestResult(params: {
  presetId: string | null;
  content: string;
  metrics: TypingMetrics;
  errorLog: TypingErrorEvent[];
}): Promise<TypingTestResult> {
  return insertResultRow(params);
}

/** 本次结果保存之前调用，得到「上一次」和「历史最好」（§6.1.9） */
export function loadComparisonBase(): Promise<ComparisonBase | null> {
  return comparisonBaseRow();
}

export function listTestResults(): Promise<TypingTestResult[]> {
  return listResultRows();
}

export async function getEnglishStatLabel(): Promise<string> {
  const count = await countResultRows();
  if (count === 0) return "暂无测试记录";
  const latest = await latestResultRowWithSpeed();
  return latest?.wpm != null
    ? `最近 ${latest.wpm.toFixed(1)} WPM · 共 ${count} 次`
    : `共 ${count} 次测试`;
}

export interface TrendPoint {
  createdAt: string;
  wpm: number;
  netWpm: number;
}

/** 趋势图用：按时间从早到晚，跳过无法计算速度的记录，只取最近 maxPoints 次 */
export function buildTrendPoints(
  newestFirst: TypingTestResult[],
  maxPoints: number = TREND_CHART_MAX_POINTS,
): TrendPoint[] {
  return newestFirst
    .filter((r): r is TypingTestResult & { wpm: number; netWpm: number } => r.wpm !== null)
    .slice(0, maxPoints)
    .reverse()
    .map((r) => ({ createdAt: r.createdAt, wpm: r.wpm, netWpm: r.netWpm ?? 0 }));
}

export function parseTypingPrefs(raw: string | null): TypingPrefs {
  if (!raw) return { ...DEFAULT_TYPING_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof TypingPrefs, unknown>>;
    return {
      showTimer:
        typeof parsed.showTimer === "boolean" ? parsed.showTimer : DEFAULT_TYPING_PREFS.showTimer,
      showLiveWpm:
        typeof parsed.showLiveWpm === "boolean"
          ? parsed.showLiveWpm
          : DEFAULT_TYPING_PREFS.showLiveWpm,
    };
  } catch {
    return { ...DEFAULT_TYPING_PREFS };
  }
}

export async function loadTypingPrefs(): Promise<TypingPrefs> {
  return parseTypingPrefs(await readEnglishSetting(TYPING_PREFS_KEY));
}

export function saveTypingPrefs(prefs: TypingPrefs): Promise<void> {
  return writeEnglishSetting(TYPING_PREFS_KEY, JSON.stringify(prefs));
}

export interface TypingDraft {
  content: string;
  /** 内容来自哪个模板；改动后仍记着，用于「保存到模板」 */
  presetId: string | null;
}

export async function loadTypingDraft(): Promise<TypingDraft> {
  const raw = await readEnglishSetting(TYPING_DRAFT_KEY);
  if (!raw) return { content: "", presetId: null };
  try {
    const parsed = JSON.parse(raw) as Partial<TypingDraft>;
    return {
      content: typeof parsed.content === "string" ? parsed.content : "",
      presetId: typeof parsed.presetId === "string" ? parsed.presetId : null,
    };
  } catch {
    return { content: "", presetId: null };
  }
}

export function saveTypingDraft(draft: TypingDraft): Promise<void> {
  return writeEnglishSetting(TYPING_DRAFT_KEY, JSON.stringify(draft));
}
