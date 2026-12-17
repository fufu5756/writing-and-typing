import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { PageShell } from "../../../shared/components/PageShell";
import { getEnglishStatLabel } from "../logic/typingService";

/** §6：英文打字区的二级页面，两个入口 */
export function EnglishHomePage() {
  const [stat, setStat] = useState("");

  useEffect(() => {
    getEnglishStatLabel()
      .then(setStat)
      .catch(() => setStat(""));
  }, []);

  return (
    <ErrorBoundary moduleName="英文打字">
      <PageShell title="英文打字 · 速度练习">
        <div className="english-entries">
          <Link to="/english/test" className="english-entry">
            <h2>打字速度测试</h2>
            <p>先输入或粘贴要测的英文，再上下对照打字；结束后显示 WPM、准确率和 Backspace 次数。</p>
            <span className="english-entry-stat muted">{stat}</span>
          </Link>
          <Link to="/english/free" className="english-entry">
            <h2>自由练习 · 横线本</h2>
            <p>不计时、不测速，在横线本上随意打字；可选手写体，内容自动保存。</p>
          </Link>
        </div>
        <p className="english-history-link">
          <Link to="/english/history">查看测试历史和 WPM 趋势 →</Link>
        </p>
      </PageShell>
    </ErrorBoundary>
  );
}
