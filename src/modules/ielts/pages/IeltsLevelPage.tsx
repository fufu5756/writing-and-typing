import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { errorMessage } from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { BandTrendChart } from "../components/BandTrendChart";
import { ProfileDialog } from "../components/ProfileDialog";
import { TASK_LABELS } from "../constants";
import { formatBand } from "../logic/bandScores";
import { getProfile } from "../logic/profileService";
import { firstAttemptScores, listScoreRecords, scoresOfTask } from "../logic/scoreService";
import { useIeltsAiStore } from "../store/ieltsAiStore";
import type { IeltsProfileVersion, IeltsScoreRecord } from "../types";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

function IeltsLevelPageInner() {
  const [records, setRecords] = useState<IeltsScoreRecord[] | null>(null);
  const [profile, setProfile] = useState<IeltsProfileVersion | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const dataVersion = useIeltsAiStore((s) => s.dataVersion);
  const openProfile = useIeltsAiStore((s) => s.openProfile);
  const profileOpen = useIeltsAiStore((s) => s.profileDialog !== null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listScoreRecords(), getProfile()])
      .then(([list, latest]) => {
        if (cancelled) return;
        setRecords(list);
        setProfile(latest);
      })
      .catch((error: unknown) => setLoadError(errorMessage(error)));
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  return (
    <PageShell
      title="雅思作文 · 水平"
      back={{ to: "/ielts", label: "作文列表" }}
      actions={
        <button type="button" className="btn btn-ghost" onClick={() => openProfile()}>
          水平档案
        </button>
      }
    >
      {loadError ? <p className="ielts-field-error">读取分数记录失败：{loadError}</p> : null}
      <p className="ielts-level-summary">
        目标分数：
        <strong>{profile?.targetBand != null ? formatBand(profile.targetBand) : "未填写"}</strong>
        <span className="muted">
          （在「水平档案」里填写）· 每次「全面批改」或「评估分数」后自动记录一条 ·
          仅供参考，非官方评分
        </span>
      </p>
      {records === null && !loadError ? <p className="muted">正在读取…</p> : null}
      {records ? (
        <>
          <div className="ielts-trends">
            <BandTrendChart
              title="Task 1"
              records={scoresOfTask(firstAttemptScores(records), "task1")}
              targetBand={profile?.targetBand ?? null}
            />
            <BandTrendChart
              title="Task 2"
              records={scoresOfTask(firstAttemptScores(records), "task2")}
              targetBand={profile?.targetBand ?? null}
            />
          </div>
          <p className="muted">
            趋势图只画原稿的分数。重写稿再次评分记为「重写版」，不画进主趋势。
          </p>
          <section className="ielts-card" aria-label="分数记录">
            <h2>分数记录（{records.length}）</h2>
            {records.length === 0 ? (
              <p className="muted">还没有分数记录。</p>
            ) : (
              <table className="ielts-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>作文</th>
                    <th>类型</th>
                    <th>总分</th>
                    <th title="Task Achievement / Response">TR</th>
                    <th title="Coherence and Cohesion">CC</th>
                    <th title="Lexical Resource">LR</th>
                    <th title="Grammatical Range and Accuracy">GRA</th>
                  </tr>
                </thead>
                <tbody>
                  {[...records].reverse().map((r) => (
                    <tr key={r.id}>
                      <td>{formatTime(r.createdAt)}</td>
                      <td>
                        {r.essayDeleted || !r.essayId ? (
                          <>
                            {r.essayLabel || "未命名作文"}
                            <span className="ielts-badge ielts-badge-muted">作文已删除</span>
                          </>
                        ) : (
                          <Link to={`/ielts/essays/${r.essayId}`}>
                            {r.essayLabel || "未命名作文"}
                          </Link>
                        )}
                        {r.isRewrite ? (
                          <span className="ielts-badge ielts-badge-muted">重写版</span>
                        ) : null}
                      </td>
                      <td>{TASK_LABELS[r.taskType]}</td>
                      <td>
                        <strong>{formatBand(r.overall)}</strong>
                      </td>
                      <td>{formatBand(r.taskResponse)}</td>
                      <td>{formatBand(r.coherenceCohesion)}</td>
                      <td>{formatBand(r.lexicalResource)}</td>
                      <td>{formatBand(r.grammaticalRange)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      ) : null}
      {profileOpen ? <ProfileDialog /> : null}
    </PageShell>
  );
}

/** §7.5 第 3 条：「水平」页面，Task 1 和 Task 2 分开的分数趋势 */
export function IeltsLevelPage() {
  return (
    <ErrorBoundary moduleName="雅思作文">
      <IeltsLevelPageInner />
    </ErrorBoundary>
  );
}
