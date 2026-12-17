import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  promptDialog,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { DEFAULT_CHAPTER_TITLE } from "../constants";
import { dueNotesByChapter } from "../logic/foreshadowing";
import { listAuthorNotes } from "../logic/memoryService";
import { useAiAssistantStore } from "../store/aiAssistantStore";
import { useWorkbenchStore } from "../store/workbenchStore";
import type { AuthorNote, ChapterMeta } from "../types";

/** 未回收、计划在本书某章回收的交代；交代清单一有改动就重新读取 */
function useDueNotes(chapters: ChapterMeta[]) {
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const [notes, setNotes] = useState<AuthorNote[]>([]);
  useEffect(() => {
    let cancelled = false;
    listAuthorNotes().then(
      (all) => {
        if (!cancelled) setNotes(all);
      },
      (error: unknown) => console.warn("[novel] 读取伏笔提醒失败", error),
    );
    return () => {
      cancelled = true;
    };
  }, [memoryVersion]);
  return useMemo(
    () =>
      dueNotesByChapter(
        notes,
        chapters.map((c) => c.id),
      ),
    [notes, chapters],
  );
}

function DueNotesHint({ notes }: { notes: AuthorNote[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="chapter-due">
      <button
        type="button"
        className="chapter-due-btn"
        aria-expanded={open}
        title="有计划在这一章回收的伏笔"
        onClick={() => setOpen((v) => !v)}
      >
        计划在本章回收的伏笔 {notes.length} 条
      </button>
      {open ? (
        <div
          className="chapter-due-pop"
          role="dialog"
          aria-label="计划在本章回收的伏笔"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <div className="chapter-due-title">计划在本章回收</div>
          <ul>
            {notes.map((note) => (
              <li key={note.id}>
                {note.content}
                {note.originalQuote ? (
                  <div className="chapter-due-quote">原话：「{note.originalQuote}」</div>
                ) : null}
              </li>
            ))}
          </ul>
          <button type="button" className="ai-msg-action" onClick={() => setOpen(false)} autoFocus>
            知道了
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** §5.3 目录：序号 + 标题 + 字数；新建、重命名、删除（二次确认）、拖拽排序 */
export function ChapterList() {
  const chapters = useWorkbenchStore((s) => s.chapters);
  const activeChapterId = useWorkbenchStore((s) => s.activeChapterId);
  const liveWordCount = useWorkbenchStore((s) => s.liveWordCount);
  const selectChapter = useWorkbenchStore((s) => s.selectChapter);
  const createChapter = useWorkbenchStore((s) => s.createChapter);
  const renameChapter = useWorkbenchStore((s) => s.renameChapter);
  const deleteChapter = useWorkbenchStore((s) => s.deleteChapter);
  const moveChapter = useWorkbenchStore((s) => s.moveChapter);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const dueNotes = useDueNotes(chapters);

  const run = (action: () => Promise<void>, failure: string) => {
    action().catch((error: unknown) => showToast(`${failure}：${errorMessage(error)}`, "error"));
  };

  const handleRename = async (chapter: ChapterMeta) => {
    const title = await promptDialog({
      title: "重命名章节",
      defaultValue: chapter.title,
      placeholder: DEFAULT_CHAPTER_TITLE,
      confirmLabel: "保存",
    });
    if (title !== null) run(() => renameChapter(chapter.id, title), "重命名失败");
  };

  const handleDelete = async (chapter: ChapterMeta) => {
    const ok = await confirmDialog({
      title: `删除「${chapter.title}」？`,
      message: "章节会移到回收站，删除前会自动保存一个版本快照，可随时恢复。",
      confirmLabel: "移到回收站",
      danger: true,
    });
    if (ok) run(() => deleteChapter(chapter.id), "删除失败");
  };

  return (
    <nav className="chapter-list" aria-label="目录">
      <div className="chapter-list-header">
        <h2>目录</h2>
        <Button variant="ghost" onClick={() => run(createChapter, "新建章节失败")}>
          + 新建章节
        </Button>
      </div>
      {chapters.length === 0 ? (
        <p className="muted chapter-empty">还没有章节，点「新建章节」开始。</p>
      ) : null}
      <ol className="chapter-items">
        {chapters.map((chapter, index) => {
          const words =
            chapter.id === activeChapterId && liveWordCount !== null
              ? liveWordCount
              : chapter.wordCount;
          const classes = [
            "chapter-item",
            chapter.id === activeChapterId ? "active" : "",
            chapter.id === draggingId ? "dragging" : "",
            chapter.id === dropTargetId && draggingId !== chapter.id ? "drop-target" : "",
          ].join(" ");
          return (
            <li
              key={chapter.id}
              className={classes}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", chapter.id);
                setDraggingId(chapter.id);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDropTargetId(chapter.id);
              }}
              onDragLeave={() => setDropTargetId((id) => (id === chapter.id ? null : id))}
              onDrop={(event) => {
                event.preventDefault();
                const movingId = event.dataTransfer.getData("text/plain") || draggingId;
                setDraggingId(null);
                setDropTargetId(null);
                if (movingId && movingId !== chapter.id) {
                  run(() => moveChapter(movingId, chapter.id), "调整顺序失败");
                }
              }}
              onDragEnd={() => {
                setDraggingId(null);
                setDropTargetId(null);
              }}
            >
              <button
                type="button"
                className="chapter-item-main"
                onClick={() => run(() => selectChapter(chapter.id), "打开章节失败")}
                onDoubleClick={() => void handleRename(chapter)}
                title="单击打开，双击重命名，拖动调整顺序"
              >
                <span className="chapter-index">{index + 1}</span>
                <span className="chapter-title">{chapter.title}</span>
                <span className="chapter-words">{words.toLocaleString("zh-CN")}</span>
              </button>
              <div className="chapter-item-actions">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void handleRename(chapter)}
                  aria-label={`重命名${chapter.title}`}
                >
                  ✎
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  onClick={() => void handleDelete(chapter)}
                  aria-label={`删除${chapter.title}`}
                >
                  ×
                </button>
              </div>
              {chapter.id === activeChapterId && dueNotes.get(chapter.id) ? (
                <DueNotesHint key={chapter.id} notes={dueNotes.get(chapter.id)!} />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
