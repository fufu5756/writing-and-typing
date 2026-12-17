import { useCallback, useEffect, useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { REVISION_REASON_LABELS } from "../logic/revisionPolicy";
import * as revisionService from "../logic/revisionService";
import { useWorkbenchStore } from "../store/workbenchStore";
import type { ChapterRevision, ChapterRevisionMeta } from "../types";
import { formatDateTime, formatWordCount } from "./format";

/** §16.2.2 章节版本历史：时间、字数、预览、一键恢复（恢复前先存当前内容） */
export function RevisionHistoryPanel() {
  const novelId = useWorkbenchStore((s) => s.novelId);
  const activeChapterId = useWorkbenchStore((s) => s.activeChapterId);
  const chapterTitle = useWorkbenchStore(
    (s) => s.chapters.find((c) => c.id === s.activeChapterId)?.title ?? "",
  );
  const [revisions, setRevisions] = useState<ChapterRevisionMeta[]>([]);
  const [preview, setPreview] = useState<ChapterRevision | null>(null);

  const reload = useCallback(async () => {
    if (!activeChapterId) {
      setRevisions([]);
      return;
    }
    setRevisions(await revisionService.listRevisions(activeChapterId));
  }, [activeChapterId]);

  useEffect(() => {
    setPreview(null);
    void reload();
  }, [reload]);

  const saveVersion = async () => {
    if (!activeChapterId) return;
    const store = useWorkbenchStore.getState();
    await store.editor?.flush();
    await revisionService.createSnapshot(
      activeChapterId,
      store.editor?.getContent() ?? "",
      "manual",
    );
    showToast("已保存一个版本", "success");
    await reload();
  };

  const restore = async (revision: ChapterRevisionMeta) => {
    if (!novelId) return;
    const ok = await confirmDialog({
      title: "恢复到这个版本？",
      message: `将恢复到 ${formatDateTime(revision.createdAt)} 的版本（${formatWordCount(revision.wordCount)}）。当前内容会先自动存为一个快照，恢复后也可以按 Ctrl/Cmd + Z 撤销。`,
      confirmLabel: "恢复",
    });
    if (!ok) return;
    try {
      const store = useWorkbenchStore.getState();
      await store.editor?.flush();
      const result = await revisionService.restoreRevision(
        novelId,
        revision.id,
        store.editor?.getContent() ?? "",
      );
      store.editor?.applyExternalContent(result.chapterId, result.content);
      store.markChapterSaved(result.chapterId, result.wordCount, new Date().toISOString());
      showToast("已恢复该版本", "success");
      setPreview(null);
      await reload();
    } catch (error) {
      showToast(`恢复失败：${errorMessage(error)}`, "error");
    }
  };

  if (!activeChapterId) return <p className="muted side-panel-content">请先打开一个章节。</p>;

  return (
    <div className="side-panel-content revision-panel">
      <div className="revision-panel-header">
        <span className="muted">「{chapterTitle}」</span>
        <Button onClick={() => void saveVersion()}>保存一个版本</Button>
      </div>
      <p className="muted info-hint">
        每 5 分钟自动保存快照；删除章节、全书替换、恢复版本前也会自动保存。每章保留最近 50
        个，手动保存的不会被自动删除。
      </p>
      {revisions.length === 0 ? <p className="muted">这一章还没有历史版本。</p> : null}
      <ul className="revision-list">
        {revisions.map((revision) => (
          <li key={revision.id} className={preview?.id === revision.id ? "active" : ""}>
            <button
              type="button"
              className="revision-item"
              onClick={async () => setPreview(await revisionService.getRevision(revision.id))}
            >
              <span>{formatDateTime(revision.createdAt)}</span>
              <span className={`revision-reason revision-${revision.reason}`}>
                {REVISION_REASON_LABELS[revision.reason]}
              </span>
              <span className="muted">{formatWordCount(revision.wordCount)}</span>
            </button>
          </li>
        ))}
      </ul>
      {preview ? (
        <div className="revision-preview">
          <div className="revision-preview-header">
            <strong>预览</strong>
            <Button variant="primary" onClick={() => void restore(preview)}>
              恢复此版本
            </Button>
          </div>
          <pre>{preview.content || "（空）"}</pre>
        </div>
      ) : null}
    </div>
  );
}
