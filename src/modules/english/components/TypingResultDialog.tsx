import { useEffect, useRef } from "react";
import { Button } from "../../../shared/components/Button";
import { formatDuration, formatWpm } from "../logic/typingMetrics";
import {
  describeDelta,
  displayChar,
  TOP_MISTYPED_IN_RESULT,
  topMistypedChars,
  type Comparison,
  type MetricDelta,
} from "../logic/typingStats";
import type { TypingErrorEvent, TypingMetrics } from "../types";

interface Props {
  metrics: TypingMetrics;
  errorLog: TypingErrorEvent[];
  /** undefined：还在读取；null：第一次测试，不显示对比 */
  comparison: Comparison | null | undefined;
  onRetry: () => void;
  onChangeContent: () => void;
  onBack: () => void;
}

/** §6.1.6：测试结束后自动弹出的结果窗口 */
function DeltaText({ delta, unit }: { delta: number; unit?: string }) {
  const { text, trend } = describeDelta(delta, unit);
  return <span className={`typing-delta typing-delta-${trend}`}>{text}</span>;
}

function ComparisonRow({ label, delta }: { label: string; delta: MetricDelta }) {
  return (
    <li>
      <span className="typing-compare-label">{label}</span>
      {delta.wpm !== null ? (
        <span>
          WPM <DeltaText delta={delta.wpm} />
        </span>
      ) : null}
      <span>
        准确率 <DeltaText delta={delta.accuracy} unit="%" />
      </span>
    </li>
  );
}

/** §6.1.9：本次最常打错的字符（含被退格删掉的），以及和上次、历史最好的对比 */
function ResultExtras({
  errorLog,
  comparison,
}: {
  errorLog: TypingErrorEvent[];
  comparison: Comparison | null | undefined;
}) {
  const top = topMistypedChars([errorLog], TOP_MISTYPED_IN_RESULT);
  return (
    <div className="typing-result-extras">
      {comparison ? (
        <ul className="typing-compare" aria-label="成绩对比">
          <ComparisonRow label="比上一次" delta={comparison.vsPrevious} />
          <ComparisonRow label="比历史最好" delta={comparison.vsBest} />
        </ul>
      ) : null}
      <div className="typing-mistyped">
        <span className="typing-compare-label">最常打错</span>
        {top.length === 0 ? (
          <span className="muted">这次没有打错过</span>
        ) : (
          <ol aria-label="最常打错的字符">
            {top.map((item) => (
              <li key={item.expected} title={`常被打成「${displayChar(item.mostTypedAs)}」`}>
                <kbd>{displayChar(item.expected)}</kbd> × {item.count}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

export function TypingResultDialog({
  metrics,
  errorLog,
  comparison,
  onRetry,
  onChangeContent,
  onBack,
}: Props) {
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    retryRef.current?.focus();
  }, []);

  return (
    <div className="dialog-backdrop">
      <div
        className="dialog typing-result-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="typing-result-title"
      >
        <h2 id="typing-result-title" className="dialog-title">
          测试完成
        </h2>
        <div className="typing-result-main">
          <div className="typing-result-wpm">
            <span className="typing-result-value">{formatWpm(metrics.wpm)}</span>
            <span className="typing-result-unit">WPM</span>
          </div>
          {metrics.wpm === null ? (
            <p className="muted">用时太短（只有 1 个字符），无法计算速度。</p>
          ) : null}
        </div>
        <dl className="typing-result-grid">
          <div>
            <dt>净速度 Net WPM</dt>
            <dd>{formatWpm(metrics.netWpm)}</dd>
          </div>
          <div>
            <dt>准确率</dt>
            <dd>{metrics.accuracy.toFixed(1)}%</dd>
          </div>
          <div>
            <dt>Backspace 次数</dt>
            <dd>{metrics.backspaceCount}</dd>
          </div>
          <div>
            <dt>用时</dt>
            <dd>{formatDuration(metrics.durationMs)}</dd>
          </div>
          <div>
            <dt>字符数</dt>
            <dd>{metrics.charCount}</dd>
          </div>
          <div>
            <dt>错误字符</dt>
            <dd>{metrics.errorCount}</dd>
          </div>
        </dl>
        <ResultExtras errorLog={errorLog} comparison={comparison} />
        <p className="muted typing-result-note">
          WPM =（字符数 ÷ 5）÷ 用时分钟数；计时从敲下第一个字符开始。
        </p>
        <div className="dialog-actions">
          <Button variant="ghost" onClick={onBack}>
            返回
          </Button>
          <Button onClick={onChangeContent}>更换内容</Button>
          <Button ref={retryRef} variant="primary" onClick={onRetry}>
            再测一次
          </Button>
        </div>
      </div>
    </div>
  );
}
