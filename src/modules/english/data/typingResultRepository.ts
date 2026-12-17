import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { TypingErrorEvent, TypingMetrics, TypingTestResult } from "../types";

interface ResultRow {
  id: string;
  preset_id: string | null;
  content_snapshot: string;
  char_count: number;
  error_count: number;
  wpm: number | null;
  net_wpm: number | null;
  accuracy: number;
  backspace_count: number;
  duration_ms: number;
  error_log: string | null;
  created_at: string;
}

const COLUMNS =
  "id, preset_id, content_snapshot, char_count, error_count, wpm, net_wpm, accuracy, backspace_count, duration_ms, error_log, created_at";

function isErrorEvent(value: unknown): value is TypingErrorEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.position === "number" &&
    typeof v.expected === "string" &&
    typeof v.typed === "string" &&
    typeof v.offsetMs === "number"
  );
}

/** 记录损坏时按「没有记录」处理，不影响历史列表 */
export function parseErrorLog(raw: string | null): TypingErrorEvent[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isErrorEvent) : null;
  } catch {
    return null;
  }
}

function toResult(row: ResultRow): TypingTestResult {
  const charCount = Number(row.char_count);
  const errorCount = Number(row.error_count);
  return {
    id: row.id,
    presetId: row.preset_id,
    contentSnapshot: row.content_snapshot,
    charCount,
    errorCount,
    correctCount: charCount - errorCount,
    wpm: row.wpm === null ? null : Number(row.wpm),
    netWpm: row.net_wpm === null ? null : Number(row.net_wpm),
    accuracy: Number(row.accuracy),
    backspaceCount: Number(row.backspace_count),
    durationMs: Number(row.duration_ms),
    errorLog: parseErrorLog(row.error_log),
    createdAt: row.created_at,
  };
}

export async function insertResultRow(params: {
  presetId: string | null;
  content: string;
  metrics: TypingMetrics;
  errorLog: TypingErrorEvent[];
}): Promise<TypingTestResult> {
  const db = await getDatabase();
  const { metrics } = params;
  const result: TypingTestResult = {
    ...metrics,
    id: createId(),
    presetId: params.presetId,
    contentSnapshot: params.content,
    errorLog: params.errorLog,
    createdAt: nowIso(),
  };
  // 结果和打错记录在同一行里一次写入，不会只存下一半
  await db.execute(
    `INSERT INTO typing_test_results (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      result.id,
      result.presetId,
      result.contentSnapshot,
      metrics.charCount,
      metrics.errorCount,
      metrics.wpm,
      metrics.netWpm,
      metrics.accuracy,
      metrics.backspaceCount,
      metrics.durationMs,
      JSON.stringify(params.errorLog),
      result.createdAt,
    ],
  );
  return result;
}

/** 最新的在前 */
export async function listResultRows(limit?: number): Promise<TypingTestResult[]> {
  const db = await getDatabase();
  const rows = await db.select<ResultRow>(
    `SELECT ${COLUMNS} FROM typing_test_results ORDER BY created_at DESC${limit ? " LIMIT $1" : ""}`,
    limit ? [limit] : [],
  );
  return rows.map(toResult);
}

/** 最近一次能计算出速度的测试（只有 1 个字符的测试没有速度） */
export async function latestResultRowWithSpeed(): Promise<TypingTestResult | null> {
  const db = await getDatabase();
  const rows = await db.select<ResultRow>(
    `SELECT ${COLUMNS} FROM typing_test_results WHERE wpm IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
  );
  return rows[0] ? toResult(rows[0]) : null;
}

export async function countResultRows(): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ count: number }>(
    "SELECT COUNT(*) AS count FROM typing_test_results",
  );
  return Number(rows[0]?.count ?? 0);
}

/** 成绩对比用：上一次测试和历史最好成绩（§6.1.9）；还没有测试时返回 null */
export async function comparisonBaseRow(): Promise<{
  previous: { wpm: number | null; accuracy: number };
  bestWpm: number | null;
  bestAccuracy: number;
} | null> {
  const db = await getDatabase();
  const latest = await db.select<{ wpm: number | null; accuracy: number }>(
    "SELECT wpm, accuracy FROM typing_test_results ORDER BY created_at DESC, id DESC LIMIT 1",
  );
  const previous = latest[0];
  if (!previous) return null;
  const best = await db.select<{ best_wpm: number | null; best_accuracy: number }>(
    "SELECT MAX(wpm) AS best_wpm, MAX(accuracy) AS best_accuracy FROM typing_test_results",
  );
  return {
    previous: {
      wpm: previous.wpm === null ? null : Number(previous.wpm),
      accuracy: Number(previous.accuracy),
    },
    bestWpm: best[0]?.best_wpm == null ? null : Number(best[0].best_wpm),
    bestAccuracy: Number(best[0]?.best_accuracy ?? previous.accuracy),
  };
}
