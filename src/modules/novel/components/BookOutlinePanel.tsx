import { useEffect, useState } from "react";
import { errorMessage } from "../../../shared/components/feedback/feedbackStore";
import { listChapterOutline } from "../logic/chapterService";
import { listAuthorNotes } from "../logic/memoryService";
import { buildBookOutline, notesForBook, type BookOutline } from "../logic/outline";
import { useAiAssistantStore } from "../store/aiAssistantStore";
import { useWorkbenchStore } from "../store/workbenchStore";

export function BookOutlinePanel({ onClose }: { onClose: () => void }) {
  const novelId = useWorkbenchStore((s) => s.novelId);
  const chapters = useWorkbenchStore((s) => s.chapters);
  const selectChapter = useWorkbenchStore((s) => s.selectChapter);
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const [outline, setOutline] = useState<BookOutline | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!novelId) return;
    let cancelled = false;
    setLoadError(null);
    void Promise.all([listChapterOutline(novelId), listAuthorNotes()]).then(
      ([rows, notes]) => {
        if (cancelled) return;
        setOutline(
          buildBookOutline(
            rows,
            notesForBook(
              notes,
              novelId,
              rows.map((row) => row.id),
            ),
          ),
        );
      },
      (error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [novelId, chapters, memoryVersion]);

  const openChapter = (chapterId: string) => {
    void selectChapter(chapterId).then(onClose, (error: unknown) => {
      setLoadError(errorMessage(error));
    });
  };

  return (
    <div className="book-outline-backdrop" role="presentation" onClick={onClose}>
      <section
        className="book-outline"
        role="dialog"
        aria-modal="true"
        aria-labelledby="book-outline-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="book-outline-header">
          <div>
            <h2 id="book-outline-title">全书大纲</h2>
            <p className="muted">章节卡片总览。点一张卡片打开那一章。</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭全书大纲">
            ×
          </button>
        </div>
        {loadError ? <p className="reference-error">读取失败：{loadError}</p> : null}
        {!outline && !loadError ? <p className="muted">正在读取大纲…</p> : null}
        {outline ? (
          <div className="book-outline-body">
            {outline.cards.length === 0 ? <p className="muted">这本小说还没有章节。</p> : null}
            <ol className="book-outline-grid">
              {outline.cards.map((card, index) => (
                <li key={card.id}>
                  <button
                    type="button"
                    className="book-outline-card"
                    onClick={() => openChapter(card.id)}
                  >
                    <span className="book-outline-index">第 {index + 1} 章</span>
                    <strong>{card.title}</strong>
                    <span className="muted">{card.wordCount.toLocaleString("zh-CN")} 字</span>
                    <span className="book-outline-summary">{card.summary}</span>
                    {card.openNotes.length > 0 ? (
                      <span className="book-outline-notes">
                        未回收伏笔
                        <ul>
                          {card.openNotes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      </span>
                    ) : (
                      <span className="muted">没有计划在本章回收的伏笔</span>
                    )}
                  </button>
                </li>
              ))}
            </ol>
            {outline.unboundNotes.length > 0 ? (
              <section className="book-outline-unbound" aria-label="尚未安排回收章节的伏笔">
                <h3>还没落到现存章节的未回收伏笔</h3>
                <ul>
                  {outline.unboundNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
