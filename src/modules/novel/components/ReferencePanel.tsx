import { useEffect, useState } from "react";
import { CHARACTER_FIELD_LABELS } from "../constants";
import { loadChapterContent } from "../logic/chapterService";
import { useWorkbenchStore } from "../store/workbenchStore";
import type { NovelCharacter } from "../types";

const CHARACTER_FIELDS = [
  "role",
  "appearance",
  "personality",
  "background",
  "relationships",
  "notes",
] as const;

function CharacterCard({ character }: { character: NovelCharacter }) {
  return (
    <article className="reference-card">
      <h3>{character.name || "未命名人物"}</h3>
      {CHARACTER_FIELDS.map((key) =>
        character[key].trim() ? (
          <p key={key}>
            <strong>{CHARACTER_FIELD_LABELS[key]}</strong>
            <span>{character[key]}</span>
          </p>
        ) : null,
      )}
    </article>
  );
}

/**
 * 只读参考面板（§17）。正文用 `<pre>` 显示，不接入主编辑器，
 * 在这里选中或滚动不会改写主编辑器记下的光标和选区。
 * 对照的章节记在工作台状态里：那一章被删，或主编辑器切到同一章时，工作台会关掉面板。
 */
export function ReferencePanel({ onClose }: { onClose: () => void }) {
  const chapters = useWorkbenchStore((s) => s.chapters);
  const characters = useWorkbenchStore((s) => s.characters);
  const activeChapterId = useWorkbenchStore((s) => s.activeChapterId);
  const editor = useWorkbenchStore((s) => s.editor);
  const referenceChapterId = useWorkbenchStore((s) => s.referenceChapterId);
  const setReferenceChapterId = useWorkbenchStore((s) => s.setReferenceChapterId);
  const others = chapters.filter((chapter) => chapter.id !== activeChapterId);
  const [characterId, setCharacterId] = useState<string | null>(null);
  const [chapterText, setChapterText] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (characterId) return;
    if (referenceChapterId && others.some((chapter) => chapter.id === referenceChapterId)) return;
    if (others[0]) setReferenceChapterId(others[0].id);
    else if (characters[0]) setCharacterId(characters[0].id);
  }, [characterId, characters, others, referenceChapterId, setReferenceChapterId]);

  useEffect(() => {
    if (characterId || !referenceChapterId) return;
    let cancelled = false;
    setLoadError(null);
    const live = editor?.getChapterContent(referenceChapterId);
    const load =
      live !== null && live !== undefined
        ? Promise.resolve(live)
        : loadChapterContent(referenceChapterId);
    void load.then(
      (text) => {
        if (!cancelled) setChapterText(text);
      },
      (error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [characterId, editor, referenceChapterId]);

  const showingChapter = !characterId && Boolean(referenceChapterId);
  const character = characterId
    ? (characters.find((item) => item.id === characterId) ?? null)
    : null;
  const choiceValue = characterId
    ? `character:${characterId}`
    : referenceChapterId
      ? `chapter:${referenceChapterId}`
      : "";

  return (
    <aside className="reference-panel" aria-label="参考">
      <div className="reference-panel-header">
        <h2>参考</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭参考">
          ×
        </button>
      </div>
      <label className="reference-picker">
        对照
        <select
          aria-label="选择参考内容"
          value={choiceValue}
          onChange={(event) => {
            const [kind, id] = event.target.value.split(":");
            if (kind === "chapter" && id) {
              setCharacterId(null);
              setReferenceChapterId(id);
            } else if (kind === "character" && id) {
              setReferenceChapterId(null);
              setCharacterId(id);
            }
          }}
        >
          {others.length > 0 ? (
            <optgroup label="其他章节">
              {others.map((chapter) => (
                <option key={chapter.id} value={`chapter:${chapter.id}`}>
                  {chapter.title}
                </option>
              ))}
            </optgroup>
          ) : null}
          {characters.length > 0 ? (
            <optgroup label="人物卡">
              {characters.map((item) => (
                <option key={item.id} value={`character:${item.id}`}>
                  {item.name || "未命名人物"}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </label>
      <div className="reference-panel-body">
        {!showingChapter && !character ? (
          <p className="muted">这本小说还没有其他章节或人物卡可以对照。</p>
        ) : null}
        {loadError ? <p className="reference-error">读取失败：{loadError}</p> : null}
        {showingChapter && !loadError ? (
          <pre className="reference-chapter">{chapterText || "（本章暂无内容）"}</pre>
        ) : null}
        {character ? <CharacterCard character={character} /> : null}
      </div>
    </aside>
  );
}
