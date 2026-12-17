import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  promptDialog,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { PageShell } from "../../../shared/components/PageShell";
import { NovelCover } from "../components/NovelCover";
import { RecycleBinPanel } from "../components/RecycleBinPanel";
import { formatDateTime, formatWordCount } from "../components/format";
import { DEFAULT_NOVEL_TITLE } from "../constants";
import { filterNovelsByTitle } from "../logic/novelService";
import { useBookshelfStore } from "../store/bookshelfStore";
import type { NovelSummary } from "../types";

/** §5.1 书架：封面网格、搜索、新建、打开、重命名、删除（二次确认，进回收站） */
export function BookshelfPage() {
  const navigate = useNavigate();
  const novels = useBookshelfStore((s) => s.novels);
  const loading = useBookshelfStore((s) => s.loading);
  const loadError = useBookshelfStore((s) => s.error);
  const load = useBookshelfStore((s) => s.load);
  const createNovel = useBookshelfStore((s) => s.createNovel);
  const renameNovel = useBookshelfStore((s) => s.renameNovel);
  const deleteNovel = useBookshelfStore((s) => s.deleteNovel);
  const [query, setQuery] = useState("");
  const [recycleOpen, setRecycleOpen] = useState(false);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => filterNovelsByTitle(novels, query), [novels, query]);

  const handleCreate = async () => {
    const title = await promptDialog({
      title: "新建小说",
      message: "输入书名即可开始，封面和简介可以稍后在工作台里设置。",
      placeholder: DEFAULT_NOVEL_TITLE,
      confirmLabel: "创建",
    });
    if (title === null) return;
    try {
      const id = await createNovel(title);
      navigate(`/novel/${id}`);
    } catch (error) {
      showToast(`创建失败：${errorMessage(error)}`, "error");
    }
  };

  const handleRename = async (novel: NovelSummary) => {
    const title = await promptDialog({
      title: "重命名小说",
      defaultValue: novel.title,
      placeholder: DEFAULT_NOVEL_TITLE,
      confirmLabel: "保存",
    });
    if (title === null) return;
    try {
      await renameNovel(novel.id, title);
    } catch (error) {
      showToast(`重命名失败：${errorMessage(error)}`, "error");
    }
  };

  const handleDelete = async (novel: NovelSummary) => {
    const ok = await confirmDialog({
      title: `删除《${novel.title}》？`,
      message: "小说会移到回收站，30 天内可以连同全部章节、人物、设定一起恢复。",
      confirmLabel: "移到回收站",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteNovel(novel.id);
      showToast(`《${novel.title}》已移到回收站`);
    } catch (error) {
      showToast(`删除失败：${errorMessage(error)}`, "error");
    }
  };

  return (
    <PageShell
      title="中文写作 · 书架"
      actions={
        <>
          <Button variant="ghost" onClick={() => setRecycleOpen((open) => !open)}>
            回收站
          </Button>
          <Button variant="primary" onClick={() => void handleCreate()}>
            + 新建小说
          </Button>
        </>
      }
    >
      <div className="bookshelf-toolbar">
        <input
          className="bookshelf-search"
          type="search"
          placeholder="按标题搜索小说"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="按标题搜索小说"
        />
        <span className="muted">共 {novels.length} 本</span>
      </div>

      {loadError ? <p className="settings-warning">读取书架失败：{loadError}</p> : null}

      {!loading && novels.length === 0 && !loadError ? (
        <div className="bookshelf-empty">
          <p>书架还是空的。</p>
          <Button variant="primary" onClick={() => void handleCreate()}>
            写第一本小说
          </Button>
        </div>
      ) : null}

      {novels.length > 0 && visible.length === 0 ? (
        <p className="muted">没有标题包含「{query}」的小说。</p>
      ) : null}

      <div className="bookshelf-grid">
        {visible.map((novel) => (
          <article key={novel.id} className="book-card">
            <button
              type="button"
              className="book-card-open"
              onClick={() => navigate(`/novel/${novel.id}`)}
              aria-label={`打开《${novel.title}》`}
            >
              <NovelCover title={novel.title} coverFile={novel.coverFile} />
              <div className="book-card-body">
                <h2 className="book-card-title">{novel.title}</h2>
                <div className="book-card-meta">
                  <span>{formatWordCount(novel.totalWords)}</span>
                  <span>{novel.chapterCount} 章</span>
                </div>
                <div className="book-card-time muted">
                  最后修改 {formatDateTime(novel.updatedAt)}
                </div>
              </div>
            </button>
            <div className="book-card-actions">
              <Button variant="ghost" onClick={() => void handleRename(novel)}>
                重命名
              </Button>
              <Button
                variant="ghost"
                className="btn-danger-text"
                onClick={() => void handleDelete(novel)}
              >
                删除
              </Button>
            </div>
          </article>
        ))}
      </div>

      {recycleOpen ? <RecycleBinPanel onClose={() => setRecycleOpen(false)} /> : null}
    </PageShell>
  );
}
