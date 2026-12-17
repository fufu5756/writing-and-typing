import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useBlocker } from "react-router-dom";
import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { registerBeforeClose } from "../../../shared/utils/closeGuard";
import { RuledPage } from "../components/RuledPage";
import {
  FREE_PRACTICE_RECOVERY_KIND,
  FREE_PRACTICE_RETRY_MS,
  FREE_PRACTICE_SAVE_DELAY_MS,
  PAGE_PREVIEW_LENGTH,
} from "../constants";
import {
  addPage,
  DEFAULT_FREE_PRACTICE_PREFS,
  deletePage,
  deletePageForever,
  listDeletedPages,
  loadFreePracticePrefs,
  openNotebook,
  restorePage,
  saveFreePracticePrefs,
  savePageContent,
} from "../logic/freePracticeService";
import { createPageSaver, type SaveStatus } from "../../../shared/utils/pageSaver";
import { PAPER_FONTS, PAPER_SIZES, paperTypography } from "../logic/ruledPaper";
import type { FreePracticePage, FreePracticePrefs, PaperFont, PaperSize } from "../types";

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: "已自动保存",
  pending: "等待保存…",
  saving: "保存中…",
  error: "保存失败，稍后自动重试",
};

function preview(content: string): string {
  const text = content.replace(/\s+/g, " ").trim();
  if (!text) return "（空白页）";
  return text.length > PAGE_PREVIEW_LENGTH ? `${text.slice(0, PAGE_PREVIEW_LENGTH)}…` : text;
}

/** 打开一页时光标放在文字末尾，接着上次写 */
function focusAtEnd(textarea: HTMLTextAreaElement | null) {
  if (!textarea) return;
  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

/** 自动保存器跟随页面存活；离开页面、关闭软件前先写完（§16.2.1） */
function usePageSaver() {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const lastError = useRef<unknown>(null);
  const [saver] = useState(() =>
    createPageSaver({
      save: savePageContent,
      delayMs: FREE_PRACTICE_SAVE_DELAY_MS,
      retryMs: FREE_PRACTICE_RETRY_MS,
      onStatus: (next, error) => {
        setStatus(next);
        if (next === "error") {
          lastError.current = error;
          console.warn("[free-practice] 保存失败", error);
        }
      },
      recovery: (pageId) => ({
        key: `english-page-${pageId}`,
        module: "english",
        kind: FREE_PRACTICE_RECOVERY_KIND,
        targetId: pageId,
      }),
    }),
  );

  useEffect(() => {
    const unregister = registerBeforeClose(async ({ force }) => {
      if (force || (await saver.flush())) return true;
      return {
        label: "横线本",
        reason: lastError.current ? errorMessage(lastError.current) : "写入失败",
        recoverable: await saver.prepareRecovery(),
        discard: () => saver.discard(),
      };
    });
    // 开发模式 StrictMode 会先卸载再挂载一次，这里不能让保存器永久停用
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
        showToast("横线本保存失败，已留在当前页面。请稍后再试。", "error");
      }
    });
  }, [blocker, saver]);

  return { saver, status };
}

function FreePracticePageInner() {
  const { saver, status } = usePageSaver();
  const [pages, setPages] = useState<FreePracticePage[]>([]);
  const [deleted, setDeleted] = useState<FreePracticePage[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<FreePracticePrefs>(DEFAULT_FREE_PRACTICE_PREFS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [undo, setUndo] = useState<{ pageId: string; content: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const index = pages.findIndex((p) => p.id === currentId);
  const current = index >= 0 ? pages[index] : undefined;
  const typography = useMemo(() => paperTypography(prefs.font, prefs.size), [prefs]);

  const persistPrefs = useCallback((next: FreePracticePrefs) => {
    setPrefs(next);
    saveFreePracticePrefs(next).catch((error: unknown) =>
      showToast(`保存横线本设置失败：${errorMessage(error)}`, "error"),
    );
  }, []);

  const goTo = useCallback(
    (pageId: string, focus = true) => {
      setCurrentId(pageId);
      setUndo(null);
      if (prefsRef.current.lastPageId !== pageId) {
        persistPrefs({ ...prefsRef.current, lastPageId: pageId });
      }
      if (focus) requestAnimationFrame(() => focusAtEnd(textareaRef.current));
    },
    [persistPrefs],
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.all([openNotebook(), loadFreePracticePrefs(), listDeletedPages()])
      .then(([loadedPages, loadedPrefs, loadedDeleted]) => {
        if (cancelled) return;
        setPages(loadedPages);
        setDeleted(loadedDeleted);
        setPrefs(loadedPrefs);
        const last = loadedPages.find((p) => p.id === loadedPrefs.lastPageId);
        setCurrentId((last ?? loadedPages[0])?.id ?? null);
        requestAnimationFrame(() => focusAtEnd(textareaRef.current));
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const changeContent = (pageId: string, content: string) => {
    setPages((list) => list.map((p) => (p.id === pageId ? { ...p, content } : p)));
    saver.update(pageId, content);
  };

  const reloadPages = async (focusId?: string, fallbackIndex = 0) => {
    const [loadedPages, loadedDeleted] = await Promise.all([openNotebook(), listDeletedPages()]);
    setPages(loadedPages);
    setDeleted(loadedDeleted);
    const target =
      loadedPages.find((p) => p.id === focusId) ??
      loadedPages[Math.min(fallbackIndex, loadedPages.length - 1)];
    if (target) goTo(target.id);
  };

  const run = (action: () => Promise<void>, failure: string) => {
    action().catch((error: unknown) => showToast(`${failure}：${errorMessage(error)}`, "error"));
  };

  const newPage = () =>
    run(async () => {
      const page = await addPage();
      setPages((list) => [...list, page]);
      goTo(page.id);
    }, "新建一页失败");

  const clearCurrent = async () => {
    if (!current || !current.content) return;
    const ok = await confirmDialog({
      title: `清空第 ${index + 1} 页？`,
      message: "这一页的文字会全部清空。清空后可以点「撤销」恢复。",
      confirmLabel: "清空",
      danger: true,
    });
    if (!ok) return;
    setUndo({ pageId: current.id, content: current.content });
    changeContent(current.id, "");
    textareaRef.current?.focus();
  };

  const undoClear = () => {
    if (!undo) return;
    changeContent(undo.pageId, undo.content);
    setUndo(null);
    textareaRef.current?.focus();
  };

  const deleteCurrent = async () => {
    if (!current) return;
    const ok = await confirmDialog({
      title: `删除第 ${index + 1} 页？`,
      message: "删除后可以在「最近删除」里恢复，30 天后自动清理。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    run(async () => {
      // 先把这一页没保存的字写进去，恢复时内容完整
      if (!(await saver.flush())) throw new Error("这一页还有内容没保存成功");
      await deletePage(current.id);
      await reloadPages(undefined, Math.max(0, index - 1));
      showToast(`已删除第 ${index + 1} 页，可在「最近删除」里恢复`, "success");
    }, "删除失败");
  };

  const restore = (page: FreePracticePage) =>
    run(async () => {
      await restorePage(page.id);
      await reloadPages(page.id);
      showToast("已恢复这一页", "success");
    }, "恢复失败");

  const removeForever = async (page: FreePracticePage) => {
    const ok = await confirmDialog({
      title: "彻底删除这一页？",
      message: `「${preview(page.content)}」彻底删除后无法恢复。`,
      confirmLabel: "彻底删除",
      danger: true,
    });
    if (!ok) return;
    run(async () => {
      await deletePageForever(page.id);
      setDeleted(await listDeletedPages());
    }, "彻底删除失败");
  };

  const flip = (step: number) => {
    const target = pages[index + step];
    if (target) goTo(target.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.key === "PageUp") {
      event.preventDefault();
      flip(-1);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      flip(1);
    }
  };

  if (loadError) {
    return (
      <div className="module-placeholder" role="alert">
        <p>横线本打开失败：{loadError}</p>
      </div>
    );
  }

  return (
    <div className="free-practice" onKeyDown={handleKeyDown}>
      <div className="free-toolbar">
        <div className="free-pager">
          <Button
            variant="ghost"
            onClick={() => flip(-1)}
            disabled={index <= 0}
            title="上一页（Ctrl+PageUp）"
          >
            ‹ 上一页
          </Button>
          <span className="free-page-number" aria-live="polite">
            {current ? `第 ${index + 1} / ${pages.length} 页` : "…"}
          </span>
          <Button
            variant="ghost"
            onClick={() => flip(1)}
            disabled={index < 0 || index >= pages.length - 1}
            title="下一页（Ctrl+PageDown）"
          >
            下一页 ›
          </Button>
          <Button onClick={newPage}>＋ 新的一页</Button>
        </div>
        <div className="free-options">
          <label className="free-option">
            字体
            <select
              value={prefs.font}
              onChange={(event) =>
                persistPrefs({ ...prefs, font: event.target.value as PaperFont })
              }
            >
              {PAPER_FONTS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <div className="free-size" role="group" aria-label="字号">
            {PAPER_SIZES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`free-size-btn${prefs.size === s.id ? " is-active" : ""}`}
                aria-pressed={prefs.size === s.id}
                onClick={() => persistPrefs({ ...prefs, size: s.id as PaperSize })}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="free-actions">
          <Button variant="ghost" onClick={() => void clearCurrent()} disabled={!current?.content}>
            清空本页
          </Button>
          <Button variant="ghost" onClick={() => void deleteCurrent()} disabled={!current}>
            删除本页
          </Button>
          <Button
            variant="ghost"
            onClick={() => setShowDeleted((v) => !v)}
            aria-expanded={showDeleted}
          >
            最近删除（{deleted.length}）
          </Button>
          <span className={`free-status${status === "error" ? " is-error" : ""}`} role="status">
            {STATUS_TEXT[status]}
          </span>
        </div>
      </div>

      {showDeleted ? (
        <div className="free-deleted">
          {deleted.length === 0 ? (
            <p className="muted">没有删除的页。删除的页会在这里保留 30 天。</p>
          ) : (
            <ul>
              {deleted.map((page) => (
                <li key={page.id}>
                  <span className="free-deleted-preview">{preview(page.content)}</span>
                  <span className="muted">30 天后自动清理</span>
                  <Button variant="ghost" onClick={() => restore(page)}>
                    恢复
                  </Button>
                  <Button variant="ghost" onClick={() => void removeForever(page)}>
                    彻底删除
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {undo && undo.pageId === currentId ? (
        <div className="free-undo" role="status">
          已清空本页。
          <Button variant="ghost" onClick={undoClear}>
            撤销
          </Button>
        </div>
      ) : null}

      {current ? (
        <RuledPage
          key={current.id}
          ref={textareaRef}
          content={current.content}
          typography={typography}
          label={`横线本第 ${index + 1} 页`}
          onChange={(content) => {
            if (undo) setUndo(null);
            changeContent(current.id, content);
          }}
          onCompositionChange={(composing) => saver.setComposing(composing)}
        />
      ) : (
        <div className="ruled-paper ruled-paper-loading" />
      )}
      <p className="free-hint muted">不计时、不测速、不记录按键，内容自动保存。</p>
    </div>
  );
}

/** §6.2：英文自由练习 · 横线本 */
export function FreePracticePage() {
  return (
    <ErrorBoundary moduleName="英文打字">
      <PageShell title="自由练习 · 横线本">
        <FreePracticePageInner />
      </PageShell>
    </ErrorBoundary>
  );
}
