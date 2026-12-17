import { useEffect, useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import {
  deletePhrase,
  listPhrases,
  PHRASE_CATEGORIES,
  PHRASE_CATEGORY_LABEL,
  updatePhrase,
  type PhraseCategory,
  type PhraseEntry,
} from "../data/phraseBookRepository";
import { usePhraseBookStore } from "../store/phraseBookStore";

export function PhraseBookList() {
  const version = usePhraseBookStore((s) => s.version);
  const [entries, setEntries] = useState<PhraseEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftCategory, setDraftCategory] = useState<PhraseCategory>("vocab");
  const [draftContent, setDraftContent] = useState("");
  const [draftNote, setDraftNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    listPhrases().then(
      (rows) => {
        if (!cancelled) setEntries(rows);
      },
      (error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [version]);

  const startEdit = (entry: PhraseEntry) => {
    setEditingId(entry.id);
    setDraftCategory(entry.category);
    setDraftContent(entry.content);
    setDraftNote(entry.note);
  };

  const saveEdit = async () => {
    if (!editingId) return;
    try {
      await updatePhrase(editingId, {
        category: draftCategory,
        content: draftContent,
        note: draftNote,
      });
      setEditingId(null);
      usePhraseBookStore.getState().bump();
      showToast("短语已更新");
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`, "error");
    }
  };

  const remove = async (entry: PhraseEntry) => {
    const ok = await confirmDialog({
      title: "删除这条短语？",
      message: entry.content,
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await deletePhrase(entry.id);
      usePhraseBookStore.getState().bump();
    } catch (error) {
      showToast(`删除失败：${errorMessage(error)}`, "error");
    }
  };

  if (loadError) return <p className="ielts-field-error">读取短语本失败：{loadError}</p>;
  if (!entries) return <p className="muted">正在读取短语本…</p>;
  if (entries.length === 0) {
    return <p className="muted">还没有短语。在批改回复或聊天回复旁点「加入短语本」。</p>;
  }

  return (
    <ul className="phrase-book-list">
      {entries.map((entry) => (
        <li key={entry.id} className="phrase-book-item">
          {editingId === entry.id ? (
            <div className="phrase-book-edit">
              <label className="field">
                <span>分类</span>
                <select
                  aria-label="编辑短语分类"
                  value={draftCategory}
                  onChange={(event) => setDraftCategory(event.target.value as PhraseCategory)}
                >
                  {PHRASE_CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {PHRASE_CATEGORY_LABEL[value]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>内容</span>
                <textarea
                  aria-label="编辑短语内容"
                  rows={4}
                  value={draftContent}
                  onChange={(event) => setDraftContent(event.target.value)}
                />
              </label>
              <label className="field">
                <span>备注</span>
                <input
                  aria-label="编辑短语备注"
                  value={draftNote}
                  onChange={(event) => setDraftNote(event.target.value)}
                />
              </label>
              <div className="phrase-book-actions">
                <Button variant="ghost" onClick={() => setEditingId(null)}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  disabled={!draftContent.trim()}
                  onClick={() => void saveEdit()}
                >
                  保存
                </Button>
              </div>
            </div>
          ) : (
            <>
              <span className="phrase-book-category">{PHRASE_CATEGORY_LABEL[entry.category]}</span>
              <p>{entry.content}</p>
              {entry.note ? <p className="muted">{entry.note}</p> : null}
              <div className="phrase-book-actions">
                <Button variant="ghost" onClick={() => startEdit(entry)}>
                  修改
                </Button>
                <Button variant="ghost" onClick={() => void remove(entry)}>
                  删除
                </Button>
              </div>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
