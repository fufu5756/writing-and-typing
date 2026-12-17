import type { PresetIssue } from "../logic/presetCheck";

/** 开始前的内容检查（§6.1.1、§16.4）；只有空内容会阻止开始 */
export function PresetIssueList({ issues }: { issues: PresetIssue[] }) {
  if (issues.length === 0) {
    return <p className="preset-check-ok">内容检查通过，可以开始测试。</p>;
  }
  return (
    <ul className="preset-issues" aria-label="内容检查">
      {issues.map((issue) => (
        <li
          key={issue.kind}
          className={`preset-issue${issue.kind === "empty" ? " preset-issue-blocking" : ""}`}
        >
          <span>{issue.message}</span>
          {issue.samples.length > 0 ? (
            <span className="preset-issue-samples">
              {issue.samples.map((sample) => (
                <code key={sample}>{sample}</code>
              ))}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
