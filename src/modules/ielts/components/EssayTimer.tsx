import { useEffect, useState } from "react";
import { EXAM_MINUTES, TASK_LABELS } from "../constants";
import type { IeltsTaskType } from "../types";

function format(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** §7.2 可选计时器：模拟考试 20 分钟（Task 1）/ 40 分钟（Task 2），到时只提示，不锁定编辑 */
export function EssayTimer({ taskType }: { taskType: IeltsTaskType }) {
  const limitMs = EXAM_MINUTES[taskType] * 60_000;
  const [enabled, setEnabled] = useState(false);
  /** 已用时间（暂停时累计），运行中时另加 startedAt 以来的时间 */
  const [elapsed, setElapsed] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [startedAt]);

  const used = elapsed + (startedAt !== null ? now - startedAt : 0);
  const remaining = limitMs - used;
  const timeUp = remaining <= 0;

  useEffect(() => {
    if (timeUp && startedAt !== null) {
      setElapsed(limitMs);
      setStartedAt(null);
    }
  }, [timeUp, startedAt, limitMs]);

  if (!enabled) {
    return (
      <button
        type="button"
        className="btn btn-ghost"
        title={`模拟考试计时：${TASK_LABELS[taskType]} ${EXAM_MINUTES[taskType]} 分钟`}
        onClick={() => setEnabled(true)}
      >
        计时器
      </button>
    );
  }

  const start = () => {
    setNow(Date.now());
    setStartedAt(Date.now());
  };
  const pause = () => {
    setElapsed(used);
    setStartedAt(null);
  };
  const reset = () => {
    setElapsed(0);
    setStartedAt(null);
  };

  return (
    <div className={`ielts-timer ${timeUp ? "ielts-timer-up" : ""}`} role="timer" aria-live="off">
      <span className="ielts-timer-value" aria-label="剩余时间">
        {timeUp ? "时间到" : format(remaining)}
      </span>
      <span className="muted">/ {EXAM_MINUTES[taskType]} 分钟</span>
      {timeUp ? null : startedAt === null ? (
        <button type="button" className="ai-msg-action" onClick={start}>
          {elapsed > 0 ? "继续" : "开始"}
        </button>
      ) : (
        <button type="button" className="ai-msg-action" onClick={pause}>
          暂停
        </button>
      )}
      <button type="button" className="ai-msg-action" onClick={reset}>
        重置
      </button>
      <button
        type="button"
        className="ai-msg-action"
        onClick={() => {
          reset();
          setEnabled(false);
        }}
      >
        关闭
      </button>
    </div>
  );
}
