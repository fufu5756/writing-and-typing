import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { loadLastWritingFor } from "../../../shared/resume/lastWriting";
import { Button } from "../../../shared/components/Button";
import { errorMessage, showToast } from "../../../shared/components/feedback/feedbackStore";
import { BookOutlinePanel } from "../components/BookOutlinePanel";
import { BookSearchPanel } from "../components/BookSearchPanel";
import { ChapterList } from "../components/ChapterList";
import { EditorToolbar } from "../components/EditorToolbar";
import { NovelEditor } from "../components/editor/NovelEditor";
import { formatWordCount } from "../components/format";
import { InfoDrawer } from "../components/InfoDrawer";
import { RecycleBinPanel } from "../components/RecycleBinPanel";
import { ReferencePanel } from "../components/ReferencePanel";
import { RevisionHistoryPanel } from "../components/RevisionHistoryPanel";
import {
  selectTotalWords,
  useWorkbenchStore,
  type SaveStatus,
  type SidePanel,
} from "../store/workbenchStore";
import { ColorModeControl } from "../../../shared/theme/ColorModeControl";
import { useSaveBeforeLeave } from "./useSaveBeforeLeave";

const SAVE_STATUS_LABEL: Record<SaveStatus, string> = {
  saved: "已保存",
  pending: "未保存",
  saving: "保存中…",
  error: "保存失败，正在重试",
};

const PANEL_TITLES: Record<Exclude<SidePanel, "none">, string> = {
  info: "小说信息",
  search: "全书查找替换",
  history: "版本历史",
  recycle: "回收站",
};

function useWorkbenchShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const store = useWorkbenchStore.getState();
      if (event.key === "F11") {
        event.preventDefault();
        store.toggleFocusMode();
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (!mod || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
      // 编辑器内部已处理；这里兜底焦点不在编辑器时的快捷键
      const inEditor = (event.target as HTMLElement | null)?.closest?.(".cm-editor");
      if (inEditor) return;
      if (key === "s") {
        event.preventDefault();
        void store.editor?.flush();
      } else if (key === "f") {
        event.preventDefault();
        store.editor?.openSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

/** 小说工作台：左目录、中编辑器、右侧可折叠面板（§5.2–5.4） */
export function WorkbenchPage() {
  const { novelId = "" } = useParams();
  const open = useWorkbenchStore((s) => s.open);
  const novel = useWorkbenchStore((s) => s.novel);
  const notFound = useWorkbenchStore((s) => s.notFound);
  const activeChapter = useWorkbenchStore((s) =>
    s.chapters.find((c) => c.id === s.activeChapterId),
  );
  const liveWordCount = useWorkbenchStore((s) => s.liveWordCount);
  const totalWords = useWorkbenchStore(selectTotalWords);
  const saveStatus = useWorkbenchStore((s) => s.saveStatus);
  const saveError = useWorkbenchStore((s) => s.saveError);
  const focusMode = useWorkbenchStore((s) => s.focusMode);
  const panel = useWorkbenchStore((s) => s.panel);
  const setPanel = useWorkbenchStore((s) => s.setPanel);
  const referenceOpen = useWorkbenchStore((s) => s.referenceOpen);
  const referenceHidToc = useWorkbenchStore((s) => s.referenceHidToc);
  const setReferenceOpen = useWorkbenchStore((s) => s.setReferenceOpen);
  const syncReferenceLayout = useWorkbenchStore((s) => s.syncReferenceLayout);
  const toggleFocusMode = useWorkbenchStore((s) => s.toggleFocusMode);
  const createChapter = useWorkbenchStore((s) => s.createChapter);
  const [outlineOpen, setOutlineOpen] = useState(false);

  useSaveBeforeLeave();
  useWorkbenchShortcuts();

  useEffect(() => {
    const onResize = () => syncReferenceLayout(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [syncReferenceLayout]);

  const [searchParams] = useSearchParams();
  const chapterParam = searchParams.get("chapter") ?? undefined;
  const resume = searchParams.get("resume") === "1";

  useEffect(() => {
    void (async () => {
      // 从首页「继续上次写作」进来：打开那一章，并回到上次的光标和滚动位置（§4）
      const record =
        resume && chapterParam ? await loadLastWritingFor("novel", chapterParam) : null;
      await open(novelId, {
        chapterId: chapterParam,
        restore: record
          ? {
              chapterId: record.targetId,
              cursor: record.cursor,
              scrollTop: record.scrollTop,
              topPos: record.topPos,
              topOffset: record.topOffset,
            }
          : null,
      });
    })().catch((error: unknown) => showToast(`打开小说失败：${errorMessage(error)}`, "error"));
  }, [novelId, open, chapterParam, resume]);

  if (notFound) {
    return (
      <div className="workbench-missing">
        <p>找不到这本小说，可能已被删除（可在书架的回收站中恢复）。</p>
        <Link to="/novel" className="btn btn-primary">
          回到书架
        </Link>
      </div>
    );
  }

  const panelButton = (id: Exclude<SidePanel, "none">, label: string) => (
    <Button variant={panel === id ? "primary" : "ghost"} onClick={() => setPanel(id)}>
      {label}
    </Button>
  );

  return (
    <div className={`workbench ${focusMode ? "workbench-focus" : ""}`}>
      <header className="workbench-header">
        <div className="workbench-header-left">
          <Link to="/novel" className="back-home-link">
            ← 书架
          </Link>
          <h1 className="workbench-title">{novel?.title ?? "加载中…"}</h1>
          <span className={`save-status save-status-${saveStatus}`} title={saveError ?? undefined}>
            {SAVE_STATUS_LABEL[saveStatus]}
          </span>
        </div>
        <div className="workbench-stats">
          {activeChapter ? (
            <span>本章 {formatWordCount(liveWordCount ?? activeChapter.wordCount)}</span>
          ) : null}
          <span>全书 {formatWordCount(totalWords)}</span>
        </div>
        <div className="workbench-header-right">
          <EditorToolbar />
          <Button variant={focusMode ? "primary" : "ghost"} onClick={toggleFocusMode} title="F11">
            {focusMode ? "退出专注" : "专注模式"}
          </Button>
          <Button variant={outlineOpen ? "primary" : "ghost"} onClick={() => setOutlineOpen(true)}>
            全书大纲
          </Button>
          <Button
            variant={referenceOpen ? "primary" : "ghost"}
            onClick={() => setReferenceOpen(!referenceOpen)}
          >
            参考
          </Button>
          <ColorModeControl compact />
          {focusMode ? null : (
            <>
              {panelButton("info", "信息")}
              {panelButton("search", "全书查找")}
              {panelButton("history", "版本历史")}
              {panelButton("recycle", "回收站")}
            </>
          )}
        </div>
      </header>

      <div className="workbench-body">
        {focusMode || referenceHidToc ? null : <ChapterList />}
        <section className="workbench-editor-area">
          {activeChapter ? <div className="editor-chapter-title">{activeChapter.title}</div> : null}
          {novel ? <NovelEditor novelId={novel.id} /> : null}
          {novel && !activeChapter ? (
            <div className="editor-empty">
              <p>这本小说还没有章节。</p>
              <Button variant="primary" onClick={() => void createChapter()}>
                新建章节
              </Button>
            </div>
          ) : null}
        </section>
        {referenceOpen ? <ReferencePanel onClose={() => setReferenceOpen(false)} /> : null}
        {outlineOpen ? <BookOutlinePanel onClose={() => setOutlineOpen(false)} /> : null}
        {!focusMode && panel !== "none" ? (
          <aside className="side-panel" aria-label={PANEL_TITLES[panel]}>
            <div className="side-panel-header">
              <h2>{PANEL_TITLES[panel]}</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPanel(panel)}
                aria-label="收起面板"
              >
                ×
              </button>
            </div>
            {panel === "info" ? <InfoDrawer /> : null}
            {panel === "search" ? <BookSearchPanel /> : null}
            {panel === "history" ? <RevisionHistoryPanel /> : null}
            {panel === "recycle" ? (
              <RecycleBinPanel
                embedded
                onClose={() => setPanel("recycle")}
                onRestored={() => {
                  const store = useWorkbenchStore.getState();
                  void store.reloadChapters();
                  void store.reloadInfo();
                }}
              />
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
