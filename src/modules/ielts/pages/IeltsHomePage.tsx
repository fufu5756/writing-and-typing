import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  promptDialog,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { ProfileDialog } from "../components/ProfileDialog";
import { MIN_WORDS, TASK_LABELS } from "../constants";
import { essayLabel } from "../logic/essayLabel";
import {
  createEssay,
  daysUntilPurge,
  deleteEssay,
  deleteEssayForever,
  listDeletedEssays,
  listEssays,
  renameEssay,
  restoreEssay,
} from "../logic/essayService";
import { useIeltsAiStore } from "../store/ieltsAiStore";
import { ieltsChatRegistry } from "../store/ieltsChatSessions";
import type { IeltsEssaySummary, IeltsTaskType } from "../types";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

function NewEssayForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [taskType, setTaskType] = useState<IeltsTaskType>("task2");
  const [topic, setTopic] = useState("");
  const [creating, setCreating] = useState(false);

  const create = async () => {
    setCreating(true);
    try {
      const essay = await createEssay(taskType, topic);
      onCreated(essay.id);
    } catch (error) {
      showToast(`新建失败：${errorMessage(error)}`, "error");
      setCreating(false);
    }
  };

  return (
    <section className="ielts-card ielts-new-essay" aria-label="新建作文">
      <h2>新建作文</h2>
      <div className="ielts-task-choice" role="radiogroup" aria-label="作文类型">
        {(["task1", "task2"] as const).map((t) => (
          <label key={t} className={taskType === t ? "ielts-task-active" : ""}>
            <input
              type="radio"
              name="task-type"
              value={t}
              checked={taskType === t}
              onChange={() => setTaskType(t)}
            />
            {TASK_LABELS[t]}
            <span className="muted">至少 {MIN_WORDS[t]} 词</span>
          </label>
        ))}
      </div>
      <textarea
        value={topic}
        rows={4}
        aria-label="作文题目"
        placeholder="粘贴或输入雅思题目（可以之后再填）"
        spellCheck={false}
        onChange={(e) => setTopic(e.target.value)}
      />
      <div className="ielts-row-actions">
        <Button variant="primary" disabled={creating} onClick={() => void create()}>
          {creating ? "正在新建…" : "新建并开始写"}
        </Button>
      </div>
    </section>
  );
}

function IeltsHomePageInner() {
  const navigate = useNavigate();
  const [essays, setEssays] = useState<IeltsEssaySummary[] | null>(null);
  const [deleted, setDeleted] = useState<IeltsEssaySummary[]>([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const dataVersion = useIeltsAiStore((s) => s.dataVersion);
  const openProfile = useIeltsAiStore((s) => s.openProfile);
  const profileOpen = useIeltsAiStore((s) => s.profileDialog !== null);
  const registry = ieltsChatRegistry();
  const streamingKeys = useSyncExternalStore(registry.subscribe, registry.getStreamingKeys);

  const reload = useCallback(async () => {
    try {
      const [active, removed] = await Promise.all([listEssays(), listDeletedEssays()]);
      setEssays(active);
      setDeleted(removed);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, dataVersion, streamingKeys]);

  const rename = async (essay: IeltsEssaySummary) => {
    const title = await promptDialog({
      title: "重命名作文",
      message: "留空则显示题目摘要。",
      defaultValue: essay.title,
      confirmLabel: "保存",
    });
    if (title === null) return;
    try {
      await renameEssay(essay.id, title);
      await reload();
    } catch (error) {
      showToast(`重命名失败：${errorMessage(error)}`, "error");
    }
  };

  const remove = async (essay: IeltsEssaySummary) => {
    const ok = await confirmDialog({
      title: "删除这篇作文？",
      message: `「${essayLabel(essay)}」会移到「最近删除」，30 天内可以恢复。它的分数记录会保留，并标注「作文已删除」。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteEssay(essay.id);
      await reload();
      showToast("已移到「最近删除」", "success");
    } catch (error) {
      showToast(`删除失败：${errorMessage(error)}`, "error");
    }
  };

  const restore = async (essay: IeltsEssaySummary) => {
    try {
      await restoreEssay(essay.id);
      await reload();
      showToast("已恢复", "success");
    } catch (error) {
      showToast(`恢复失败：${errorMessage(error)}`, "error");
    }
  };

  const removeForever = async (essay: IeltsEssaySummary) => {
    const ok = await confirmDialog({
      title: "彻底删除？",
      message: `「${essayLabel(essay)}」的正文、AI 对话和附加的图片会被彻底删除，不能恢复。分数记录仍会保留。`,
      confirmLabel: "彻底删除",
      danger: true,
    });
    if (!ok) return;
    try {
      ieltsChatRegistry().discard(essay.id);
      await deleteEssayForever(essay.id);
      await reload();
    } catch (error) {
      showToast(`删除失败：${errorMessage(error)}`, "error");
    }
  };

  return (
    <PageShell
      title="雅思作文 · 纠错辅导"
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => openProfile()}>
            水平档案
          </button>
          <Link to="/ielts/level" className="btn btn-ghost">
            水平
          </Link>
          <Link to="/ielts/phrases" className="btn btn-ghost">
            短语本
          </Link>
        </>
      }
    >
      <div className="ielts-home">
        <NewEssayForm onCreated={(id) => navigate(`/ielts/essays/${id}`)} />
        <section className="ielts-card ielts-essay-list" aria-label="作文列表">
          <h2>我的作文</h2>
          {loadError ? <p className="ielts-field-error">读取作文失败：{loadError}</p> : null}
          {essays === null && !loadError ? <p className="muted">正在读取…</p> : null}
          {essays?.length === 0 ? (
            <p className="muted">还没有作文。在左边选好 Task 1 或 Task 2，粘贴题目后开始写。</p>
          ) : null}
          {essays && essays.length > 0 ? (
            <table className="ielts-table">
              <thead>
                <tr>
                  <th>作文</th>
                  <th>类型</th>
                  <th>创建时间</th>
                  <th>字数</th>
                  <th>AI 批改</th>
                  <th aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {essays.map((essay) => (
                  <tr key={essay.id}>
                    <td>
                      <Link to={`/ielts/essays/${essay.id}`} className="ielts-essay-link">
                        {essayLabel(essay)}
                      </Link>
                      {streamingKeys.includes(essay.id) ? (
                        <span className="ielts-badge ielts-badge-busy" title="AI 正在回复这篇作文">
                          AI 回复中
                        </span>
                      ) : null}
                    </td>
                    <td>{TASK_LABELS[essay.taskType]}</td>
                    <td>{formatTime(essay.createdAt)}</td>
                    <td>
                      <span
                        className={
                          essay.wordCount >= MIN_WORDS[essay.taskType] ? "ielts-word-ok" : ""
                        }
                      >
                        {essay.wordCount}
                      </span>
                    </td>
                    <td>
                      {essay.reviewedAt ? (
                        <span
                          className="ielts-badge"
                          title={`最近一次：${formatTime(essay.reviewedAt)}`}
                        >
                          已批改
                        </span>
                      ) : (
                        <span className="muted">未批改</span>
                      )}
                    </td>
                    <td className="ielts-table-actions">
                      <button
                        type="button"
                        className="ai-msg-action"
                        onClick={() => void rename(essay)}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        className="ai-msg-action"
                        onClick={() => void remove(essay)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {deleted.length > 0 ? (
            <div className="ielts-deleted">
              <button
                type="button"
                className="ai-link"
                aria-expanded={showDeleted}
                onClick={() => setShowDeleted((v) => !v)}
              >
                最近删除（{deleted.length}）{showDeleted ? "▲" : "▼"}
              </button>
              {showDeleted ? (
                <ul>
                  {deleted.map((essay) => (
                    <li key={essay.id}>
                      <span>
                        {TASK_LABELS[essay.taskType]} · {essayLabel(essay)}
                      </span>
                      <span className="muted">
                        删除于 {formatTime(essay.deletedAt!)} · {daysUntilPurge(essay.deletedAt!)}{" "}
                        天后自动清理
                      </span>
                      <button
                        type="button"
                        className="ai-msg-action"
                        onClick={() => void restore(essay)}
                      >
                        恢复
                      </button>
                      <button
                        type="button"
                        className="ai-msg-action"
                        onClick={() => void removeForever(essay)}
                      >
                        彻底删除
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
      {profileOpen ? <ProfileDialog /> : null}
    </PageShell>
  );
}

/** §7.1 作文管理：新建（Task 1 / Task 2 + 题目）、列表、重命名、删除进「最近删除」 */
export function IeltsHomePage() {
  return (
    <ErrorBoundary moduleName="雅思作文">
      <IeltsHomePageInner />
    </ErrorBoundary>
  );
}
