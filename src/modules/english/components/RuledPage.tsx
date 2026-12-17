import { forwardRef, useLayoutEffect, useState, type CSSProperties } from "react";
import { estimateBaseline, ruleOffset, type PaperTypography } from "../logic/ruledPaper";

/**
 * 实测一行文字的基线离行顶多远。用一个高度为 0、按基线对齐的行内块做标记，
 * 它的位置就是基线；浏览器、字体、系统不同也不用猜字体的度量值。
 * 没有排版能力的环境（测试）返回 null。
 */
function measureBaseline(t: PaperTypography): number | null {
  if (typeof document === "undefined") return null;
  const probe = document.createElement("div");
  probe.style.cssText = [
    "position:absolute",
    "left:-9999px",
    "top:0",
    "visibility:hidden",
    "white-space:nowrap",
    "margin:0",
    "padding:0",
    "border:0",
    `font-family:${t.family}`,
    `font-size:${t.fontSize}px`,
    `line-height:${t.lineHeight}px`,
  ].join(";");
  const text = document.createElement("span");
  text.textContent = "Hxgy";
  const marker = document.createElement("span");
  marker.style.cssText = "display:inline-block;width:1px;height:0;vertical-align:baseline";
  probe.append(text, marker);
  document.body.append(probe);
  const box = probe.getBoundingClientRect();
  const baseline = marker.getBoundingClientRect().top - box.top;
  probe.remove();
  return box.height > 0 ? baseline : null;
}

/** 手写体打包在本地，第一次用时要等字体文件加载完再测，否则测到的是后备字体的基线 */
function waitForFont(t: PaperTypography): Promise<unknown> {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts || t.family.startsWith("var(")) return Promise.resolve();
  return fonts.load(`${t.fontSize}px ${t.family}`).catch(() => undefined);
}

function useBaseline(t: PaperTypography): number {
  const [measured, setMeasured] = useState<{ key: string; value: number } | null>(null);
  const key = `${t.family}|${t.fontSize}|${t.lineHeight}`;

  useLayoutEffect(() => {
    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const value = measureBaseline(t);
      if (value !== null) setMeasured({ key, value });
    };
    update();
    void waitForFont(t).then(update);
    return () => {
      cancelled = true;
    };
    // t 的各字段已体现在 key 里
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return measured?.key === key ? measured.value : estimateBaseline(t.fontSize, t.lineHeight);
}

interface Props {
  content: string;
  typography: PaperTypography;
  label: string;
  onChange: (content: string) => void;
  onCompositionChange: (composing: boolean) => void;
}

/**
 * 横线本的一页（§6.2）：纸白底、浅蓝灰横线、左侧红色竖线；行高等于横线间距，
 * 每行文字的基线落在横线上。内容超过一页时纸张变长，在外层滚动（§16.4）。
 * 用「隐藏副本撑高」的方式让输入框随内容变高，不用 JS 量高度，输入时页面不跳动。
 */
export const RuledPage = forwardRef<HTMLTextAreaElement, Props>(function RuledPage(
  { content, typography, label, onChange, onCompositionChange },
  ref,
) {
  const baseline = useBaseline(typography);
  const offset = ruleOffset(baseline, typography.lineHeight, typography.paddingTop);
  const style = {
    "--paper-font": typography.family,
    "--paper-font-size": `${typography.fontSize}px`,
    "--paper-line": `${typography.lineHeight}px`,
    "--paper-pad-top": `${typography.paddingTop}px`,
    "--paper-pad-bottom": `${typography.paddingBottom}px`,
    "--rule-offset": `${offset}px`,
  } as CSSProperties;

  return (
    <div className="ruled-paper" style={style} data-rule-offset={offset}>
      <div className="ruled-grow" data-value={content}>
        <textarea
          ref={ref}
          className="ruled-input"
          value={content}
          aria-label={label}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={() => onCompositionChange(true)}
          onCompositionEnd={() => onCompositionChange(false)}
        />
      </div>
    </div>
  );
});
