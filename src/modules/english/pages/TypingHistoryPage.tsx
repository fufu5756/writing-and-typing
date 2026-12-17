import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { errorMessage } from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { WpmTrendChart } from "../components/WpmTrendChart";
import { PRESET_SUMMARY_LENGTH } from "../constants";
import { summarizePreset } from "../logic/presetCheck";
import { formatDuration, formatWpm } from "../logic/typingMetrics";
import { buildTrendPoints, listTestResults } from "../logic/typingService";
import { displayChar, TOP_MISTYPED_IN_HISTORY, topMistypedChars } from "../logic/typingStats";
import type { TypingTestResult } from "../types";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

/** §6.1.9：所有测试累计的易错字符（含被退格删掉的错误） */
function MistypedSummary({ results }: { results: TypingTestResult[] }) {
  const logged = results.filter((r) => r.errorLog !== null);
  const top = topMistypedChars(
    logged.map((r) => r.errorLog),
    TOP_MISTYPED_IN_HISTORY,
  );
  return (
    <section className="typing-mistyped-summary" aria-label="累计易错字符">
      <h2>累计易错字符</h2>
      {top.length === 0 ? (
        <p className="muted">
          {logged.length === 0 ? "还没有逐次打错的记录。" : "目前的测试里没有打错过。"}
        </p>
      ) : (
        <ol>
          {top.map((item) => (
            <li key={item.expected}>
              <kbd>{displayChar(item.expected)}</kbd>
              <span className="typing-mistyped-count">{item.count} 次</span>
              <span className="muted">常打成 {displayChar(item.mostTypedAs)}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="muted typing-mistyped-note">
        统计 {logged.length} 次测试，包括打错后又用退格改掉的字符
        {logged.length < results.length
          ? `；另有 ${results.length - logged.length} 次较早的测试没有逐次记录，未计入`
          : ""}
        。
      </p>
    </section>
  );
}

/** §6.1.8：每次测试的结果列表和 WPM 趋势 */
function TypingHistoryPageInner() {
  const [results, setResults] = useState<TypingTestResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listTestResults()
      .then(setResults)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  return (
    <PageShell
      title="测试历史"
      actions={
        <Link to="/english/test" className="btn btn-secondary">
          去测试
        </Link>
      }
    >
      {error ? <p className="typing-error-text">读取记录失败：{error}</p> : null}
      {results === null && !error ? <p className="muted">加载中…</p> : null}
      {results?.length === 0 ? (
        <div className="module-placeholder">
          <p>还没有测试记录。完成一次测试后，结果会自动保存在这里。</p>
        </div>
      ) : null}
      {results && results.length > 0 ? (
        <>
          <WpmTrendChart points={buildTrendPoints(results)} />
          <MistypedSummary results={results} />
          <div className="typing-history-table-wrap">
            <table className="typing-history-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>内容摘要</th>
                  <th>WPM</th>
                  <th>净 WPM</th>
                  <th>准确率</th>
                  <th>Backspace</th>
                  <th>用时</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDateTime(r.createdAt)}</td>
                    <td className="typing-history-summary" title={r.contentSnapshot}>
                      {summarizePreset(r.contentSnapshot, PRESET_SUMMARY_LENGTH)}
                    </td>
                    <td>{formatWpm(r.wpm)}</td>
                    <td>{formatWpm(r.netWpm)}</td>
                    <td>{r.accuracy.toFixed(1)}%</td>
                    <td>{r.backspaceCount}</td>
                    <td>{formatDuration(r.durationMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </PageShell>
  );
}

export function TypingHistoryPage() {
  return (
    <ErrorBoundary moduleName="英文打字">
      <TypingHistoryPageInner />
    </ErrorBoundary>
  );
}
