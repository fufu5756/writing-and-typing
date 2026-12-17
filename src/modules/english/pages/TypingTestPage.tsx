import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useBlocker, useNavigate } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { TypingResultDialog } from "../components/TypingResultDialog";
import { TypingTestView } from "../components/TypingTestView";
import {
  DEFAULT_TYPING_PREFS,
  loadComparisonBase,
  loadTypingPrefs,
  saveTestResult,
} from "../logic/typingService";
import { compareResult, type Comparison } from "../logic/typingStats";
import { useTypingTestStore } from "../store/typingTestStore";
import type { TypingErrorEvent, TypingMetrics, TypingPrefs } from "../types";

export const TYPING_SETUP_PATH = "/english/test";
export const ENGLISH_HOME_PATH = "/english";

/**
 * 测试中离开（Esc、返回、返回首页）先确认「是否放弃本次测试」，放弃则不保存记录（§16.4）。
 * 结束后立即保存记录并弹出结果（§6.1.6、§6.1.8）。
 */
function TypingTestPageInner() {
  const active = useTypingTestStore((s) => s.active);
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<TypingPrefs>(DEFAULT_TYPING_PREFS);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    metrics: TypingMetrics;
    errorLog: TypingErrorEvent[];
    /** undefined：还在读取；null：第一次测试，没有可比的 */
    comparison?: Comparison | null;
  } | null>(null);
  const [inProgress, setInProgress] = useState(false);
  const confirming = useRef(false);

  useEffect(() => {
    void loadTypingPrefs()
      .then(setPrefs)
      .catch(() => undefined);
  }, []);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      inProgress && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (blocker.state !== "blocked" || confirming.current) return;
    confirming.current = true;
    void confirmDialog({
      title: "是否放弃本次测试？",
      message: "放弃后本次测试不保存记录。",
      confirmLabel: "放弃",
      cancelLabel: "继续测试",
      danger: true,
    }).then((abandon) => {
      confirming.current = false;
      if (abandon) blocker.proceed();
      else {
        blocker.reset();
        document.querySelector<HTMLElement>(".typing-capture")?.focus();
      }
    });
  }, [blocker]);

  const handleFinished = useCallback(
    (metrics: TypingMetrics, errorLog: TypingErrorEvent[]) => {
      setInProgress(false);
      setResult({ metrics, errorLog });
      if (!active) return;
      // 先读出「上一次」和「历史最好」，再保存本次，对比里就不会包含本次
      void (async () => {
        let comparison: Comparison | null = null;
        try {
          comparison = compareResult(metrics, await loadComparisonBase());
        } catch (error) {
          console.warn("[english] 读取历史成绩失败", error);
        }
        setResult((current) =>
          current?.metrics === metrics ? { ...current, comparison } : current,
        );
        await saveTestResult({
          presetId: active.presetId,
          content: active.content,
          metrics,
          errorLog,
        });
      })().catch((error: unknown) =>
        showToast(`保存测试记录失败：${errorMessage(error)}`, "error"),
      );
    },
    [active],
  );

  if (!active) return <Navigate to={TYPING_SETUP_PATH} replace />;

  return (
    <PageShell
      title="打字速度测试"
      actions={
        <Button variant="ghost" onClick={() => navigate(TYPING_SETUP_PATH)}>
          退出测试
        </Button>
      }
    >
      <TypingTestView
        key={attempt}
        content={active.content}
        prefs={prefs}
        onProgressChange={setInProgress}
        onFinished={handleFinished}
        onEscape={() => navigate(TYPING_SETUP_PATH)}
      />
      {result ? (
        <TypingResultDialog
          metrics={result.metrics}
          errorLog={result.errorLog}
          comparison={result.comparison}
          onRetry={() => {
            setResult(null);
            setAttempt((value) => value + 1);
          }}
          onChangeContent={() => navigate(TYPING_SETUP_PATH)}
          onBack={() => navigate(ENGLISH_HOME_PATH)}
        />
      ) : null}
    </PageShell>
  );
}

export function TypingTestPage() {
  return (
    <ErrorBoundary moduleName="英文打字">
      <TypingTestPageInner />
    </ErrorBoundary>
  );
}
