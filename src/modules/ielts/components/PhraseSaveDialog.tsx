import { useEffect, useState } from "react";
import { Button } from "../../../shared/components/Button";
import { errorMessage, showToast } from "../../../shared/components/feedback/feedbackStore";
import {
  insertPhrase,
  PHRASE_CATEGORIES,
  PHRASE_CATEGORY_LABEL,
  type PhraseCategory,
} from "../data/phraseBookRepository";
import { usePhraseBookStore } from "../store/phraseBookStore";

export function PhraseSaveDialog({
  initialContent,
  onClose,
}: {
  initialContent: string;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<PhraseCategory>("vocab");
  const [content, setContent] = useState(initialContent);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setContent(initialContent);
  }, [initialContent]);

  const save = async () => {
    setSaving(true);
    try {
      await insertPhrase({ category, content });
      usePhraseBookStore.getState().bump();
      showToast("已加入短语本");
      onClose();
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`, "error");
      setSaving(false);
    }
  };

  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="phrase-save-title">
        <h2 id="phrase-save-title">加入短语本</h2>
        <label className="field">
          <span>分类</span>
          <select
            aria-label="短语分类"
            value={category}
            onChange={(event) => setCategory(event.target.value as PhraseCategory)}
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
            aria-label="短语内容"
            rows={5}
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
        </label>
        <div className="dialog-actions">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={saving || !content.trim()}
            onClick={() => void save()}
          >
            保存
          </Button>
        </div>
      </div>
    </div>
  );
}
