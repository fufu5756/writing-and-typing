import { useEffect, useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { PROFILE_TEMPLATE } from "../logic/aiPrompt";
import { formatBand } from "../logic/bandScores";
import {
  listProfileVersions,
  parseTargetBand,
  restoreProfileVersion,
  saveProfileByUser,
} from "../logic/profileService";
import { useIeltsAiStore, type ProfileTab } from "../store/ieltsAiStore";
import type { IeltsProfileVersion, ProfileReason } from "../types";

const REASON_LABELS: Record<ProfileReason, string> = {
  auto: "AI 更新",
  manual: "手动修改",
  remember: "记住这条",
  restore: "回退",
  undo: "撤销",
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

/** §7.5 第 5 条：查看、修改、删除档案内容，填写目标分数，查看历史版本并回退 */
export function ProfileDialog() {
  const tab = useIeltsAiStore((s) => s.profileDialog);
  const openProfile = useIeltsAiStore((s) => s.openProfile);
  const closeProfile = useIeltsAiStore((s) => s.closeProfile);
  const dataVersion = useIeltsAiStore((s) => s.dataVersion);
  const backgroundStatus = useIeltsAiStore((s) => s.backgroundStatus);
  const [versions, setVersions] = useState<IeltsProfileVersion[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listProfileVersions()
      .then((list) => {
        if (!cancelled) setVersions(list);
      })
      .catch((error: unknown) => showToast(`读取水平档案失败：${errorMessage(error)}`, "error"));
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeProfile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeProfile]);

  if (!tab) return null;
  const tabs: Array<{ id: ProfileTab; label: string }> = [
    { id: "profile", label: "水平档案" },
    { id: "history", label: `历史版本${versions ? `（${versions.length}）` : ""}` },
  ];

  return (
    <div
      className="dialog-backdrop ielts-profile-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeProfile();
      }}
    >
      <div
        className="dialog ielts-profile-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="水平档案"
      >
        <div className="ielts-profile-header">
          <h2 className="dialog-title">学生水平档案</h2>
          <div className="ielts-tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`ielts-tab ${tab === t.id ? "ielts-tab-active" : ""}`}
                onClick={() => openProfile(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <Button variant="ghost" onClick={closeProfile}>
            关闭
          </Button>
        </div>
        <div className="ielts-profile-body">
          {versions === null ? (
            <p className="muted">正在读取…</p>
          ) : tab === "profile" ? (
            <ProfileEditor
              key={versions[0]?.id ?? "empty"}
              latest={versions[0] ?? null}
              backgroundStatus={backgroundStatus}
            />
          ) : (
            <ProfileHistory versions={versions} />
          )}
        </div>
      </div>
    </div>
  );
}

function ProfileEditor({
  latest,
  backgroundStatus,
}: {
  latest: IeltsProfileVersion | null;
  backgroundStatus: string | null;
}) {
  const [content, setContent] = useState(latest?.content ?? "");
  const [target, setTarget] = useState(latest?.targetBand != null ? String(latest.targetBand) : "");
  const [saving, setSaving] = useState(false);
  const parsedTarget = parseTargetBand(target);
  const dirty =
    content.trim() !== (latest?.content ?? "").trim() ||
    (parsedTarget !== "invalid" && parsedTarget !== (latest?.targetBand ?? null));

  const save = async () => {
    if (parsedTarget === "invalid") {
      showToast("目标分数要在 0–9 之间，以 0.5 为单位，例如 6.5。", "error");
      return;
    }
    setSaving(true);
    try {
      await saveProfileByUser(content, parsedTarget);
      useIeltsAiStore.getState().bumpData();
      showToast("水平档案已保存（之前的版本可在「历史版本」里找回）", "success");
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ielts-profile-pane">
      <p className="ielts-profile-intro">
        这份档案跨所有作文使用：每次向雅思 AI 发消息都会带上它。每轮对话后 AI
        会在后台更新它（可在设置里关闭后台 AI 任务）；你在这里手动写的行，之后 AI 更新时会保留。
        分数仅供参考，非官方评分。
      </p>
      <label className="ielts-target-field">
        <span>目标分数</span>
        <input
          inputMode="decimal"
          value={target}
          placeholder="如 7"
          aria-invalid={parsedTarget === "invalid"}
          onChange={(e) => setTarget(e.target.value)}
        />
        {parsedTarget === "invalid" ? (
          <span className="ielts-field-error">0–9 之间，以 0.5 为单位</span>
        ) : null}
      </label>
      <textarea
        className="ielts-profile-editor"
        value={content}
        aria-label="水平档案内容"
        placeholder={`还没有档案。第一次批改后 AI 会自动建立，也可以自己先写，例如：\n${PROFILE_TEMPLATE}`}
        onChange={(e) => setContent(e.target.value)}
      />
      <div className="ielts-row-actions">
        <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? "保存中…" : "保存"}
        </Button>
        {!content.trim() ? (
          <Button variant="ghost" onClick={() => setContent(PROFILE_TEMPLATE)}>
            填入格式模板
          </Button>
        ) : null}
        {latest ? (
          <span className="muted">
            第 {latest.version} 版 · {REASON_LABELS[latest.reason]} · {formatTime(latest.createdAt)}
          </span>
        ) : null}
        {backgroundStatus ? <span className="muted">{backgroundStatus}</span> : null}
      </div>
      {latest && latest.userLines.length > 0 ? (
        <details className="ielts-user-lines">
          <summary>我手动写入、AI 更新时必须保留的内容（{latest.userLines.length} 行）</summary>
          <ul>
            {latest.userLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function ProfileHistory({ versions }: { versions: IeltsProfileVersion[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(versions[0]?.id ?? null);
  const selected = versions.find((v) => v.id === selectedId) ?? null;

  const restore = async (version: IeltsProfileVersion) => {
    const ok = await confirmDialog({
      title: "回退水平档案？",
      message: `把档案回退到第 ${version.version} 版（${formatTime(version.createdAt)}）。当前内容会保留在历史版本里。`,
      confirmLabel: "回退",
    });
    if (!ok) return;
    try {
      await restoreProfileVersion(version.id);
      useIeltsAiStore.getState().bumpData();
      showToast(`已回退到第 ${version.version} 版`, "success");
    } catch (error) {
      showToast(`回退失败：${errorMessage(error)}`, "error");
    }
  };

  if (versions.length === 0) {
    return <p className="muted">还没有历史版本。第一次批改或手动保存后会出现在这里。</p>;
  }
  return (
    <div className="ielts-history">
      <ol className="ielts-history-list">
        {versions.map((v, index) => (
          <li key={v.id}>
            <button
              type="button"
              className={`ielts-history-item ${v.id === selectedId ? "ielts-history-item-active" : ""}`}
              onClick={() => setSelectedId(v.id)}
            >
              <strong>
                第 {v.version} 版{index === 0 ? "（当前）" : ""}
              </strong>
              <span className="muted">
                {REASON_LABELS[v.reason]} · {formatTime(v.createdAt)}
              </span>
              {v.summary ? <span className="ielts-history-summary">{v.summary}</span> : null}
            </button>
          </li>
        ))}
      </ol>
      {selected ? (
        <div className="ielts-history-preview">
          <div className="ielts-row-actions">
            <span>
              目标分数：{selected.targetBand != null ? formatBand(selected.targetBand) : "未填写"}
            </span>
            {selected.id !== versions[0]?.id ? (
              <Button variant="primary" onClick={() => void restore(selected)}>
                回退到这一版
              </Button>
            ) : null}
          </div>
          <pre className="ielts-history-content">{selected.content || "（空）"}</pre>
        </div>
      ) : null}
    </div>
  );
}
