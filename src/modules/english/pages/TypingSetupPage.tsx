import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { Button } from "../../../shared/components/Button";
import { confirmDialog } from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { PresetIssueList } from "../components/PresetIssueList";
import { PresetLibrary } from "../components/PresetLibrary";
import { usePresetLibrary } from "../components/usePresetLibrary";
import { DRAFT_SAVE_DELAY_MS } from "../constants";
import { normalizePreset, presetNeedsNormalize } from "../logic/normalizePreset";
import { checkPreset } from "../logic/presetCheck";
import {
  DEFAULT_TYPING_PREFS,
  loadTypingDraft,
  loadTypingPrefs,
  saveTypingDraft,
  saveTypingPrefs,
  type TypingDraft,
} from "../logic/typingService";
import { useTypingTestStore } from "../store/typingTestStore";
import type { TypingPreset, TypingPrefs } from "../types";

export const TYPING_RUN_PATH = "/english/test/run";

/** 停止输入约 1 秒保存草稿；离开页面时立即保存 */
function useDraft() {
  const [draft, setDraft] = useState<TypingDraft>({ content: "", presetId: null });
  const [loaded, setLoaded] = useState(false);
  const pending = useRef<TypingDraft | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    void loadTypingDraft()
      .then(setDraft)
      .finally(() => setLoaded(true));
    return () => {
      window.clearTimeout(timer.current);
      if (pending.current) void saveTypingDraft(pending.current);
    };
  }, []);

  const update = (next: TypingDraft) => {
    setDraft(next);
    pending.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      pending.current = null;
      void saveTypingDraft(next);
    }, DRAFT_SAVE_DELAY_MS);
  };

  const flush = async () => {
    window.clearTimeout(timer.current);
    if (pending.current) {
      const value = pending.current;
      pending.current = null;
      await saveTypingDraft(value);
    }
  };

  return { draft, loaded, update, flush };
}

function TypingSetupPageInner() {
  const navigate = useNavigate();
  const startTest = useTypingTestStore((s) => s.start);
  const { draft, loaded, update, flush } = useDraft();
  const library = usePresetLibrary();
  const [prefs, setPrefs] = useState<TypingPrefs>(DEFAULT_TYPING_PREFS);
  const check = useMemo(() => checkPreset(draft.content), [draft.content]);
  const activePreset = library.presets.find((p) => p.id === draft.presetId) ?? null;
  const modifiedFromPreset = activePreset !== null && activePreset.content !== draft.content;

  useEffect(() => {
    void loadTypingPrefs()
      .then(setPrefs)
      .catch(() => undefined);
  }, []);

  const changePrefs = (next: TypingPrefs) => {
    setPrefs(next);
    void saveTypingPrefs(next);
  };

  const applyPreset = async (preset: TypingPreset) => {
    const replacing =
      draft.content.trim() !== "" &&
      draft.content !== preset.content &&
      !(activePreset && activePreset.content === draft.content);
    if (replacing) {
      const ok = await confirmDialog({
        title: `用模板「${preset.name}」替换当前内容？`,
        message: "当前输入框里的内容还没有存为模板，替换后会丢失。",
        confirmLabel: "替换",
      });
      if (!ok) return;
    }
    update({ content: preset.content, presetId: preset.id });
  };

  const start = async () => {
    if (!check.canStart) return;
    await flush();
    startTest({ content: check.content, presetId: modifiedFromPreset ? null : draft.presetId });
    navigate(TYPING_RUN_PATH);
  };

  return (
    <PageShell
      title="打字速度测试"
      actions={
        <Link to="/english/history" className="btn btn-ghost">
          历史记录
        </Link>
      }
    >
      <div className="typing-setup">
        <section className="typing-setup-main">
          <label className="field">
            <span>测试内容（输入或粘贴英文）</span>
            <textarea
              className="typing-setup-input"
              value={draft.content}
              disabled={!loaded}
              spellCheck={false}
              placeholder="例如：The quick brown fox jumps over the lazy dog."
              onChange={(event) => update({ ...draft, content: event.target.value })}
            />
          </label>
          <div className="typing-setup-normalize">
            <Button
              disabled={!loaded || draft.content.length === 0}
              title="把弯引号、破折号、全角标点和特殊空白改成键盘上能直接打的字符"
              onClick={() => {
                if (!presetNeedsNormalize(draft.content)) return;
                update({ ...draft, content: normalizePreset(draft.content), presetId: null });
              }}
            >
              一键规范化
            </Button>
          </div>
          <div className="typing-setup-meta muted">
            {check.content.length} 个字符（含空格和换行）
            {activePreset
              ? ` · 来自模板「${activePreset.name}」${modifiedFromPreset ? "（已修改）" : ""}`
              : ""}
          </div>
          <PresetIssueList issues={check.issues} />
          <div className="typing-setup-options">
            <label>
              <input
                type="checkbox"
                checked={prefs.showTimer}
                onChange={(event) => changePrefs({ ...prefs, showTimer: event.target.checked })}
              />
              测试中显示用时
            </label>
            <label>
              <input
                type="checkbox"
                checked={prefs.showLiveWpm}
                onChange={(event) => changePrefs({ ...prefs, showLiveWpm: event.target.checked })}
              />
              测试中显示实时速度（默认关闭，避免干扰）
            </label>
          </div>
          <div className="typing-setup-actions">
            <Button
              disabled={draft.content.length === 0}
              onClick={async () => {
                const preset = await library.saveAsNew(draft.content);
                if (preset) update({ ...draft, presetId: preset.id });
              }}
            >
              存为模板
            </Button>
            {modifiedFromPreset && activePreset ? (
              <Button onClick={() => void library.saveInto(activePreset, draft.content)}>
                保存到模板「{activePreset.name}」
              </Button>
            ) : null}
            <Button variant="primary" disabled={!check.canStart} onClick={() => void start()}>
              开始测试
            </Button>
          </div>
        </section>
        <PresetLibrary
          presets={library.presets}
          deleted={library.deleted}
          activePresetId={draft.presetId}
          onUse={(preset) => void applyPreset(preset)}
          onRename={(preset) => void library.rename(preset)}
          onDelete={async (preset) => {
            const removed = await library.remove(preset);
            if (removed && draft.presetId === preset.id) update({ ...draft, presetId: null });
          }}
          onRestore={(preset) => void library.restore(preset)}
          onDeleteForever={(preset) => void library.removeForever(preset)}
        />
      </div>
    </PageShell>
  );
}

export function TypingSetupPage() {
  return (
    <ErrorBoundary moduleName="英文打字">
      <TypingSetupPageInner />
    </ErrorBoundary>
  );
}
