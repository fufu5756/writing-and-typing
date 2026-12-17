import { useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import type { BookMatch } from "../logic/bookSearch";
import { countBookReplacements, executeBookReplace, searchBook } from "../logic/bookReplaceService";
import { useWorkbenchStore } from "../store/workbenchStore";

/** §5.4 全书查找（点击跳转）与全书替换（先显示数量并二次确认，替换前自动快照） */
export function BookSearchPanel() {
  const novelId = useWorkbenchStore((s) => s.novelId);
  const chapters = useWorkbenchStore((s) => s.chapters);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<BookMatch[] | null>(null);
  const [busy, setBusy] = useState(false);

  const options = { caseSensitive };

  const runSearch = async () => {
    if (!novelId || !query) return;
    setBusy(true);
    try {
      await useWorkbenchStore.getState().editor?.flush();
      setResults(await searchBook(novelId, query, options));
    } catch (error) {
      showToast(`查找失败：${errorMessage(error)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const jumpTo = async (match: BookMatch) => {
    const store = useWorkbenchStore.getState();
    await store.selectChapter(match.chapterId);
    store.editor?.select(match.from, match.to);
  };

  const runReplace = async () => {
    if (!novelId || !query) return;
    setBusy(true);
    try {
      const store = useWorkbenchStore.getState();
      await store.editor?.flush();
      const count = await countBookReplacements(novelId, query, replacement, options);
      if (count === 0) {
        showToast(`全书没有找到「${query}」。`);
        return;
      }
      const ok = await confirmDialog({
        title: `全书替换 ${count} 处？`,
        message: `将把全书中的「${query}」替换为「${replacement}」，共 ${count} 处。替换前会为每个受影响的章节自动保存一个版本快照，可在「版本历史」中恢复。`,
        confirmLabel: `替换 ${count} 处`,
        danger: true,
      });
      if (!ok) return;
      await store.editor?.flush();
      const changed = await executeBookReplace(novelId, query, replacement, options, count);
      for (const chapter of changed) {
        store.editor?.applyExternalContent(chapter.chapterId, chapter.content);
        store.markChapterSaved(chapter.chapterId, chapter.wordCount, new Date().toISOString());
      }
      showToast(`已替换 ${count} 处，涉及 ${changed.length} 个章节。`, "success");
      setResults(await searchBook(novelId, query, options));
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const chapterIndex = new Map(chapters.map((chapter, index) => [chapter.id, index + 1]));

  return (
    <div className="side-panel-content book-search">
      <p className="muted info-hint">当前章节内查找替换请按 Ctrl/Cmd + F。</p>
      <label className="info-field">
        <span>查找</span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) void runSearch();
          }}
          placeholder="例如人物名、地名"
        />
      </label>
      <label className="info-field">
        <span>替换为</span>
        <input value={replacement} onChange={(event) => setReplacement(event.target.value)} />
      </label>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={caseSensitive}
          onChange={(event) => setCaseSensitive(event.target.checked)}
        />
        区分大小写
      </label>
      <div className="book-search-actions">
        <Button variant="primary" onClick={() => void runSearch()} disabled={busy || !query}>
          全书查找
        </Button>
        <Button variant="danger" onClick={() => void runReplace()} disabled={busy || !query}>
          全书替换…
        </Button>
      </div>
      {results !== null ? (
        <div className="book-search-results">
          <p className="muted">共找到 {results.length} 处</p>
          <ul>
            {results.map((match, index) => (
              <li key={`${match.chapterId}-${match.from}-${index}`}>
                <button
                  type="button"
                  className="book-search-hit"
                  onClick={() => void jumpTo(match)}
                >
                  <span className="book-search-chapter">
                    {chapterIndex.get(match.chapterId) ?? "?"}. {match.chapterTitle}
                  </span>
                  <span className="book-search-snippet">
                    …{match.before}
                    <mark>{match.match}</mark>
                    {match.after}…
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
