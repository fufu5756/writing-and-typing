import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useBlocker, useParams, useSearchParams } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import {
  confirmDialog,
  errorMessage,
  promptDialog,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { Button } from "../../../shared/components/Button";
import { PageShell } from "../../../shared/components/PageShell";
import { registerBeforeClose } from "../../../shared/utils/closeGuard";
import { createPageSaver, type PageSaver, type SaveStatus } from "../../../shared/utils/pageSaver";
import type { RecoveryTarget } from "../../../shared/recovery/recoveryJournal";
import {
  flushLastWriting,
  loadLastWritingFor,
  rememberLastWriting,
} from "../../../shared/resume/lastWriting";
import { EssayTimer } from "../components/EssayTimer";
import { EssayVersionCompare } from "../components/EssayVersionCompare";
import { listEssayVersions } from "../logic/essayVersions";
import {
  getRewrite,
  saveRewriteContent,
  ensureRewrite,
  clearRewrite,
} from "../data/rewriteRepository";
import { askRewriteCompare } from "../logic/rewriteSend";
import { IeltsAiAssistant } from "../components/IeltsAiAssistant";
import { PhraseBookPanel } from "../components/PhraseBookPanel";
import { ProfileDialog } from "../components/ProfileDialog";
import {
  CLOSE_ORDER_SAVE_ESSAY,
  ESSAY_RECOVERY_CONTENT,
  ESSAY_RECOVERY_REWRITE,
  ESSAY_RECOVERY_TOPIC,
  ESSAY_AUTOSAVE_DELAY_MS,
  ESSAY_AUTOSAVE_RETRY_MS,
  ESSAY_FONT_SIZES,
  TASK_LABELS,
} from "../constants";
import {
  DEFAULT_ESSAY_EDITOR_PREFS,
  loadEditorPrefs,
  saveEditorPrefs,
  type EssayEditorPrefs,
} from "../logic/editorPrefs";
import { essayLabel } from "../logic/essayLabel";
import { getEssay, renameEssay, saveEssayContent, updateEssayTopic } from "../logic/essayService";
import { countEnglishWords, wordGoal } from "../logic/wordCount";
import { useIeltsAiStore } from "../store/ieltsAiStore";
import type { IeltsEssay, IeltsEssayVersion } from "../types";

const SAVE_LABELS: Record<SaveStatus, string> = {
  saved: "已自动保存",
  pending: "未保存…",
  saving: "保存中…",
  error: "保存失败，稍后自动重试",
};

/** 保存器的键：「正文:作文 id」「题目:作文 id」 */
const CONTENT_KEY = "content:";
const TOPIC_KEY = "topic:";
const REWRITE_KEY = "rewrite:";

async function saveField(key: string, value: string): Promise<void> {
  if (key.startsWith(CONTENT_KEY)) await saveEssayContent(key.slice(CONTENT_KEY.length), value);
  else if (key.startsWith(REWRITE_KEY))
    await saveRewriteContent(key.slice(REWRITE_KEY.length), value);
  else await updateEssayTopic(key.slice(TOPIC_KEY.length), value);
}

function essayRecoveryTarget(key: string): RecoveryTarget {
  if (key.startsWith(REWRITE_KEY)) {
    const essayId = key.slice(REWRITE_KEY.length);
    return {
      key: `ielts-essay-${ESSAY_RECOVERY_REWRITE}-${essayId}`,
      module: "ielts",
      kind: ESSAY_RECOVERY_REWRITE,
      targetId: essayId,
    };
  }
  const isContent = key.startsWith(CONTENT_KEY);
  const essayId = key.slice(isContent ? CONTENT_KEY.length : TOPIC_KEY.length);
  const kind = isContent ? ESSAY_RECOVERY_CONTENT : ESSAY_RECOVERY_TOPIC;
  return { key: `ielts-essay-${kind}-${essayId}`, module: "ielts", kind, targetId: essayId };
}

/** 自动保存器跟随页面存活；离开页面、关闭软件前先写完（§16.2.1） */
function useEssaySaver(): { saver: PageSaver; status: SaveStatus; saveCount: number } {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [saveCount, setSaveCount] = useState(0);
  const lastError = useRef<unknown>(null);
  const [saver] = useState(() =>
    createPageSaver({
      save: saveField,
      delayMs: ESSAY_AUTOSAVE_DELAY_MS,
      retryMs: ESSAY_AUTOSAVE_RETRY_MS,
      onStatus: (next, error) => {
        setStatus(next);
        if (next === "saved") setSaveCount((n) => n + 1);
        if (next === "error") {
          lastError.current = error;
          console.warn("[ielts] 保存作文失败", error);
        }
      },
      recovery: essayRecoveryTarget,
    }),
  );

  useEffect(() => {
    const unregister = registerBeforeClose(async ({ force }) => {
      if (force || (await saver.flush())) return true;
      return {
        label: "雅思作文",
        reason: lastError.current ? errorMessage(lastError.current) : "写入失败",
        recoverable: await saver.prepareRecovery(),
        discard: () => saver.discard(),
      };
    }, CLOSE_ORDER_SAVE_ESSAY);
    return () => {
      unregister();
      void saver.flush();
    };
  }, [saver]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && saver.hasPending(),
  );
  const blockerRef = useRef(blocker);
  blockerRef.current = blocker;

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void saver.flush().then((ok) => {
      const current = blockerRef.current;
      if (current.state !== "blocked") return;
      if (ok) current.proceed();
      else {
        current.reset();
        showToast("作文保存失败，已留在当前页面。请稍后再试。", "error");
      }
    });
  }, [blocker, saver]);

  return { saver, status, saveCount };
}

function EssayEditor({
  essay,
  saver,
  saveCount,
}: {
  essay: IeltsEssay;
  saver: PageSaver;
  saveCount: number;
}) {
  const [topic, setTopic] = useState(essay.topic);
  const [content, setContent] = useState(essay.content);
  const [prefs, setPrefs] = useState<EssayEditorPrefs>(DEFAULT_ESSAY_EDITOR_PREFS);
  const contentRef = useRef(content);
  contentRef.current = content;
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [rewriting, setRewriting] = useState(false);
  const [rewrite, setRewrite] = useState("");
  const [hasRewrite, setHasRewrite] = useState(false);
  const [showOriginal, setShowOriginal] = useState(true);
  const rewriteRef = useRef(rewrite);
  rewriteRef.current = rewrite;
  const rewritingRef = useRef(rewriting);
  rewritingRef.current = rewriting;

  useEffect(() => {
    let cancelled = false;
    void getRewrite(essay.id).then((saved) => {
      if (cancelled || !saved) return;
      setHasRewrite(true);
      setRewrite(saved.content);
      setRewriting(true);
    });
    return () => {
      cancelled = true;
    };
  }, [essay.id]);

  useEffect(() => {
    loadEditorPrefs()
      .then(setPrefs)
      .catch(() => undefined);
  }, []);

  const [searchParams] = useSearchParams();
  const resume = searchParams.get("resume") === "1";

  // §4「继续上次写作」：记下最后打开的作文、光标和滚动位置
  const rememberPosition = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    rememberLastWriting({
      module: "ielts",
      targetId: essay.id,
      parentId: "",
      cursor: body.selectionStart,
      scrollTop: body.scrollTop,
    });
  }, [essay.id]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let cancelled = false;
    body.focus();
    body.setSelectionRange(body.value.length, body.value.length);
    rememberPosition();
    if (resume) {
      void loadLastWritingFor("ielts", essay.id).then((record) => {
        if (cancelled || !record) return;
        const pos = Math.min(Math.max(record.cursor, 0), body.value.length);
        body.focus();
        body.setSelectionRange(pos, pos);
        body.scrollTop = record.scrollTop;
        rememberPosition();
      });
    }
    return () => {
      cancelled = true;
      void flushLastWriting();
    };
  }, [essay.id, resume, rememberPosition]);

  const dataVersion = useIeltsAiStore((s) => s.dataVersion);
  const [versions, setVersions] = useState<IeltsEssayVersion[]>([]);
  const [comparing, setComparing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    listEssayVersions(essay.id).then(
      (list) => {
        if (!cancelled) setVersions(list);
      },
      (error: unknown) => console.warn("[ielts] 读取批改版本失败", error),
    );
    return () => {
      cancelled = true;
    };
  }, [essay.id, dataVersion]);

  const activeText = rewriting ? rewrite : content;
  const words = countEnglishWords(activeText);
  const goal = wordGoal(essay.taskType, words);

  const startRewrite = async () => {
    if (!(await saver.flush())) {
      showToast("原文还没保存成功，稍后再重写。", "error");
      return;
    }
    const saved = await ensureRewrite(essay.id);
    setRewrite(saved.content);
    setHasRewrite(true);
    setRewriting(true);
    setShowOriginal(true);
  };

  const restartRewrite = async () => {
    const ok = await confirmDialog({
      title: "重新开始重写？",
      message: "当前重写稿会清空。原稿不会被改动。",
      confirmLabel: "清空重写稿",
    });
    if (!ok) return;
    await clearRewrite(essay.id);
    setRewrite("");
    saver.update(`${REWRITE_KEY}${essay.id}`, "");
  };

  const composing = {
    onCompositionStart: () => saver.setComposing(true),
    onCompositionEnd: () => saver.setComposing(false),
  };

  return (
    <>
      <div className="ielts-editor-toolbar">
        <span className={`ielts-word-goal ${goal.reached ? "ielts-word-goal-ok" : ""}`}>
          {words} 词 · {goal.reached ? "已达标" : `还需 ${goal.remaining} 词`}
          <span className="muted">
            （{TASK_LABELS[essay.taskType]} 至少 {goal.min} 词）
          </span>
        </span>
        <EssayTimer taskType={essay.taskType} />
        {versions.length > 0 && !rewriting ? (
          <Button
            variant="ghost"
            title="把本次和上一次批改时的正文并排显示，标出改动"
            onClick={() => setComparing(true)}
          >
            修改前后对比
          </Button>
        ) : null}
        {versions.length > 0 || essay.reviewedAt ? (
          rewriting ? (
            <>
              <Button variant="ghost" onClick={() => setShowOriginal((open) => !open)}>
                {showOriginal ? "隐藏原文" : "显示原文"}
              </Button>
              <Button variant="ghost" onClick={() => setRewriting(false)}>
                返回原文
              </Button>
              <Button variant="ghost" onClick={() => void restartRewrite()}>
                重新开始重写
              </Button>
              <Button
                variant="primary"
                disabled={!rewrite.trim()}
                onClick={() => {
                  void saver.flush().then((ok) => {
                    if (!ok) {
                      showToast("重写稿还没保存成功，稍后再对比。", "error");
                      return;
                    }
                    void askRewriteCompare(essay.id).catch((error: unknown) =>
                      showToast(errorMessage(error), "error"),
                    );
                  });
                }}
              >
                请 AI 对比进步
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => void startRewrite()}>
              {hasRewrite ? "继续重写" : "重写一遍"}
            </Button>
          )
        ) : null}
        <label className="ielts-font-size">
          字号
          <select
            value={prefs.fontSize}
            onChange={(e) => {
              const next = { fontSize: Number(e.target.value) };
              setPrefs(next);
              saveEditorPrefs(next).catch((error: unknown) =>
                showToast(`保存字号失败：${errorMessage(error)}`, "error"),
              );
            }}
          >
            {ESSAY_FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="ielts-topic">
        <span>题目</span>
        <textarea
          value={topic}
          rows={3}
          readOnly={rewriting}
          placeholder="粘贴或输入雅思题目"
          spellCheck={false}
          onChange={(e) => {
            if (rewriting) return;
            setTopic(e.target.value);
            saver.update(`${TOPIC_KEY}${essay.id}`, e.target.value);
          }}
          {...composing}
        />
      </label>
      <div className={`ielts-rewrite ${rewriting && showOriginal ? "ielts-rewrite-split" : ""}`}>
        {rewriting && showOriginal ? (
          <section className="ielts-original" aria-label="原文（只读）">
            <h2>原文（只读）</h2>
            <pre>{content || "（原文为空）"}</pre>
          </section>
        ) : null}
        {rewriting ? (
          <textarea
            className="ielts-body"
            aria-label="重写稿"
            value={rewrite}
            placeholder="在这里重写。原稿不会被改动。"
            spellCheck
            lang="en"
            style={{ fontSize: prefs.fontSize }}
            onChange={(e) => {
              setRewrite(e.target.value);
              saver.update(`${REWRITE_KEY}${essay.id}`, e.target.value);
            }}
            {...composing}
          />
        ) : (
          <textarea
            ref={bodyRef}
            className="ielts-body"
            aria-label="作文正文"
            value={content}
            placeholder="在这里写作文正文…"
            spellCheck
            lang="en"
            style={{ fontSize: prefs.fontSize }}
            onChange={(e) => {
              setContent(e.target.value);
              saver.update(`${CONTENT_KEY}${essay.id}`, e.target.value);
              rememberPosition();
            }}
            onSelect={rememberPosition}
            onScroll={rememberPosition}
            {...composing}
          />
        )}
      </div>
      {comparing && versions.length > 0 ? (
        <EssayVersionCompare
          versions={versions}
          getCurrent={() => contentRef.current}
          onClose={() => setComparing(false)}
        />
      ) : null}
      <IeltsAiAssistant
        essayId={essay.id}
        getContent={() => (rewritingRef.current ? rewriteRef.current : contentRef.current)}
        isRewriting={() => rewritingRef.current}
        flush={() => saver.flush()}
        saveCount={saveCount}
      />
    </>
  );
}

function IeltsEssayPageInner() {
  const { essayId = "" } = useParams();
  const { saver, status, saveCount } = useEssaySaver();
  const [essay, setEssay] = useState<IeltsEssay | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const openProfile = useIeltsAiStore((s) => s.openProfile);
  const profileOpen = useIeltsAiStore((s) => s.profileDialog !== null);
  const [phraseOpen, setPhraseOpen] = useState(false);

  const reload = useCallback(async () => {
    try {
      const found = await getEssay(essayId);
      setEssay(found && !found.deletedAt ? found : null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [essayId]);

  useEffect(() => {
    setEssay(undefined);
    void reload();
  }, [reload]);

  const rename = async () => {
    if (!essay) return;
    const title = await promptDialog({
      title: "重命名作文",
      message: "留空则显示题目摘要。",
      defaultValue: essay.title,
      confirmLabel: "保存",
    });
    if (title === null) return;
    try {
      await renameEssay(essay.id, title);
      setEssay({ ...essay, title: title.trim() });
    } catch (error) {
      showToast(`重命名失败：${errorMessage(error)}`, "error");
    }
  };

  const title = essay ? `${TASK_LABELS[essay.taskType]} · ${essayLabel(essay, 30)}` : "雅思作文";

  return (
    <PageShell
      title={title}
      back={{ to: "/ielts", label: "作文列表" }}
      actions={
        <>
          <span className={`ielts-save-status ielts-save-${status}`}>{SAVE_LABELS[status]}</span>
          {essay ? (
            <button type="button" className="btn btn-ghost" onClick={() => void rename()}>
              重命名
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={() => openProfile()}>
            水平档案
          </button>
          <Link to="/ielts/level" className="btn btn-ghost">
            水平
          </Link>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPhraseOpen((open) => !open)}
          >
            短语本
          </button>
        </>
      }
    >
      {loadError ? <p className="ielts-field-error">读取作文失败：{loadError}</p> : null}
      {essay === undefined && !loadError ? <p className="muted">正在读取…</p> : null}
      {essay === null ? (
        <div className="module-placeholder">
          <p>这篇作文不存在或已被删除。删除的作文可以在作文列表的「最近删除」里恢复。</p>
          <Link to="/ielts" className="btn btn-primary">
            返回作文列表
          </Link>
        </div>
      ) : null}
      {essay ? (
        <div className={phraseOpen ? "ielts-writing-with-phrases" : undefined}>
          <EssayEditor key={essay.id} essay={essay} saver={saver} saveCount={saveCount} />
          {phraseOpen ? <PhraseBookPanel onClose={() => setPhraseOpen(false)} /> : null}
        </div>
      ) : null}
      {profileOpen ? <ProfileDialog /> : null}
    </PageShell>
  );
}

/** §7.2 作文编辑器：题目、正文、实时单词数、可选计时、自动保存、字号可调；右下角 AI 小窗口 */
export function IeltsEssayPage() {
  return (
    <ErrorBoundary moduleName="雅思作文">
      <IeltsEssayPageInner />
    </ErrorBoundary>
  );
}
