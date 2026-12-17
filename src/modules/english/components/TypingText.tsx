import { memo, useLayoutEffect, useRef } from "react";
import { NEWLINE_MARKER } from "../constants";
import { charStatusAt } from "../logic/typingMetrics";
import type { CharStatus } from "../types";

interface Run {
  status: CharStatus;
  text: string;
}

/** 相邻同状态的字符合并成一段，长文本时每次按键只需比对少量节点 */
function buildRuns(length: number, statusAt: (index: number) => CharStatus, text: string): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < length; i += 1) {
    const status = statusAt(i);
    const char = text[i] ?? "";
    const last = runs.at(-1);
    if (last && last.status === status && status !== "current") last.text += char;
    else runs.push({ status, text: char });
  }
  return runs;
}

/** 换行显示为「↵」再真正换行，打错的换行和空格靠底色才看得见 */
function displayText(text: string): string {
  return text.replace(/\n/g, `${NEWLINE_MARKER}\n`);
}

function useScrollIntoView(dependency: unknown) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [dependency]);
  return ref;
}

/** 下半部分：预设内容，标出已正确、错误和当前应输入的位置（§6.1.2） */
export const TargetText = memo(function TargetText({
  target,
  typed,
}: {
  target: string;
  typed: string;
}) {
  const currentRef = useScrollIntoView(typed.length);
  const runs = buildRuns(target.length, (i) => charStatusAt(target, typed, i), target);
  return (
    <div className="typing-text" aria-label="预设内容">
      {runs.map((run, index) => (
        <span
          key={index}
          ref={run.status === "current" ? currentRef : undefined}
          className={`typing-char typing-char-${run.status}`}
        >
          {displayText(run.text)}
        </span>
      ))}
    </div>
  );
});

/** 上半部分：已打出的内容，错误字符标红，末尾显示光标（§6.1.2） */
export const TypedText = memo(function TypedText({
  target,
  typed,
  showCaret,
}: {
  target: string;
  typed: string;
  showCaret: boolean;
}) {
  const caretRef = useScrollIntoView(typed.length);
  const runs = buildRuns(
    typed.length,
    (i) => (typed[i] === target[i] ? "correct" : "error"),
    typed,
  );
  return (
    <div className="typing-text" aria-label="我的输入">
      {runs.map((run, index) => (
        <span key={index} className={`typing-char typing-typed-${run.status}`}>
          {displayText(run.text)}
        </span>
      ))}
      <span
        ref={caretRef}
        className={`typing-caret${showCaret ? "" : " typing-caret-hidden"}`}
        aria-hidden="true"
      />
    </div>
  );
});
