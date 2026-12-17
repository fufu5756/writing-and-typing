import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { showToast } from "../../../shared/components/feedback/feedbackStore";
import { TIMER_TICK_MS } from "../constants";
import {
  calculateLiveWpm,
  computeTypingMetrics,
  formatDuration,
  formatWpm,
} from "../logic/typingMetrics";
import {
  applyTypingKey,
  createTypingSession,
  elapsedMs,
  isSessionFinished,
  isSessionStarted,
  type TypingSession,
} from "../logic/typingSession";
import type { TypingErrorEvent, TypingMetrics, TypingPrefs } from "../types";
import { TargetText, TypedText } from "./TypingText";

/** 不能用来移动光标或改中间内容的键（§6.1.7），以及会滚动页面的键 */
const SWALLOWED_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Delete",
  "Tab",
  "Insert",
]);

interface Props {
  content: string;
  prefs: TypingPrefs;
  onProgressChange: (inProgress: boolean) => void;
  onFinished: (metrics: TypingMetrics, errorLog: TypingErrorEvent[]) => void;
  onEscape: () => void;
}

function useNow(running: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(performance.now()), TIMER_TICK_MS);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

/**
 * 测试页上下两等分（§6.1.2）：上半部分是打字区，下半部分是只读的预设内容。
 * 打字区是可聚焦但不可编辑的元素：不可编辑的元素上输入法不会启动，也没有可粘贴的位置（§6.1.7）。
 */
export function TypingTestView({ content, prefs, onProgressChange, onFinished, onEscape }: Props) {
  const [session, setSession] = useState<TypingSession>(() => createTypingSession(content));
  // 连续按键可能先于重新渲染到达，按键处理总是基于最新状态
  const sessionRef = useRef(session);
  const [focused, setFocused] = useState(false);
  const [imeHint, setImeHint] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const reportedFinish = useRef(false);
  const started = isSessionStarted(session);
  const finished = isSessionFinished(session);
  const now = useNow(started && !finished);

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  useEffect(() => {
    onProgressChange((started || session.backspaceCount > 0) && !finished);
  }, [started, finished, session.backspaceCount, onProgressChange]);

  useEffect(() => {
    if (!finished || reportedFinish.current) return;
    reportedFinish.current = true;
    onFinished(
      computeTypingMetrics({
        target: session.target,
        typed: session.typed,
        durationMs: elapsedMs(session, 0),
        backspaceCount: session.backspaceCount,
      }),
      session.errors,
    );
  }, [finished, session, onFinished]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
      return;
    }
    const { session: next, outcome } = applyTypingKey(
      sessionRef.current,
      {
        key: event.key,
        repeat: event.repeat,
        isComposing: event.nativeEvent.isComposing,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
      },
      performance.now(),
    );
    if (outcome === "ime") {
      setImeHint(true);
      return;
    }
    if (outcome === "shortcut" && event.key.toLowerCase() === "v") {
      showToast("测试中不能粘贴", "info");
    }
    if (outcome === "handled" || outcome === "shortcut" || SWALLOWED_KEYS.has(event.key)) {
      event.preventDefault();
    }
    if (outcome === "handled") {
      setImeHint(false);
      sessionRef.current = next;
      setSession(next);
    }
  };

  const elapsed = elapsedMs(session, now);
  const liveWpm = calculateLiveWpm(session.typed.length, elapsed);

  return (
    <div className="typing-test">
      <div className="typing-status" aria-live="off">
        {prefs.showTimer ? (
          <span className="typing-status-item">
            用时 <strong>{started ? formatDuration(elapsed) : "未开始"}</strong>
          </span>
        ) : null}
        {prefs.showLiveWpm ? (
          <span className="typing-status-item">
            速度 <strong>{started ? formatWpm(liveWpm) : "—"}</strong> WPM
          </span>
        ) : null}
        <span className="typing-status-item">
          进度 {session.typed.length} / {session.target.length}
        </span>
        <span className="typing-status-item muted">Backspace {session.backspaceCount} 次</span>
        <span className="typing-status-hint muted">
          {started ? "按 Esc 放弃本次测试" : "敲下第一个字符开始计时"}
        </span>
      </div>

      <section
        className={`typing-pane typing-pane-input${focused ? " is-focused" : ""}`}
        onMouseDown={(event) => {
          event.preventDefault();
          areaRef.current?.focus();
        }}
      >
        <div className="typing-pane-label">我的输入</div>
        <div
          ref={areaRef}
          className="typing-capture"
          tabIndex={0}
          role="textbox"
          aria-label="打字区"
          aria-readonly={finished}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPaste={(event) => {
            event.preventDefault();
            showToast("测试中不能粘贴", "info");
          }}
          onDrop={(event) => event.preventDefault()}
          onDragOver={(event) => event.preventDefault()}
        >
          <TypedText target={session.target} typed={session.typed} showCaret={!finished} />
        </div>
        {!focused && !finished ? <div className="typing-focus-hint">点击这里继续打字</div> : null}
        {imeHint ? (
          <div className="typing-ime-hint" role="status">
            检测到输入法正在输入。测试区只接受英文，请切换到英文输入（输入法输入的内容不计入）。
          </div>
        ) : null}
      </section>

      <section className="typing-pane typing-pane-target">
        <div className="typing-pane-label">预设内容</div>
        <div className="typing-target-scroll">
          <TargetText target={session.target} typed={session.typed} />
        </div>
      </section>
    </div>
  );
}
