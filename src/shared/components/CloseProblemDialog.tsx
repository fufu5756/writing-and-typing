import { useEffect, useState } from "react";
import {
  dismissCloseProblem,
  forceCloseAfterProblem,
  retryCloseAfterProblem,
  useCloseDialogStore,
} from "../utils/closeGuard";
import { Button } from "./Button";

/**
 * 关窗时有内容保存失败（§16.2.1）：不直接关窗，让我选择。
 * - 重试保存；
 * - 关闭，下次打开时恢复：未保存的内容已另存在恢复记录里（§16.2.7），下次启动自动写回；
 * - 放弃未保存内容并关闭：要再点一次确认，恢复记录一并删除。
 */
export function CloseProblemDialog() {
  const problems = useCloseDialogStore((s) => s.problems);
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);

  useEffect(() => {
    if (!problems) {
      setConfirmDiscard(false);
      setRetryFailed(false);
      setBusy(false);
    }
  }, [problems]);

  if (!problems) return null;
  const recoverable = problems.every((problem) => problem.recoverable);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="dialog-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) dismissCloseProblem();
      }}
    >
      <div
        className="dialog close-problem-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="close-problem-title"
      >
        <h2 id="close-problem-title" className="dialog-title">
          有内容没能保存，窗口还没有关闭
        </h2>
        <ul className="close-problem-list">
          {problems.map((problem) => (
            <li key={problem.label}>
              <strong>{problem.label}</strong>：{problem.reason}
            </li>
          ))}
        </ul>
        <p className="dialog-message">
          {recoverable
            ? "未保存的内容已另存一份。可以先关闭，下次打开软件时会自动恢复；也可以重试保存。"
            : "未保存的内容没能另存，关闭后无法恢复。建议先检查磁盘空间后重试保存。"}
          {retryFailed ? " 刚才重试仍然失败。" : ""}
        </p>
        <div className="dialog-actions close-problem-actions">
          <Button variant="ghost" disabled={busy} onClick={dismissCloseProblem}>
            取消
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (!confirmDiscard) {
                setConfirmDiscard(true);
                return;
              }
              void run(() => forceCloseAfterProblem(true));
            }}
          >
            {confirmDiscard ? "确认放弃（无法找回）" : "放弃未保存内容并关闭"}
          </Button>
          {recoverable ? (
            <Button disabled={busy} onClick={() => void run(() => forceCloseAfterProblem(false))}>
              关闭，下次打开时恢复
            </Button>
          ) : null}
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setRetryFailed(false);
                if (!(await retryCloseAfterProblem())) setRetryFailed(true);
              })
            }
          >
            {busy ? "处理中…" : "重试保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}
