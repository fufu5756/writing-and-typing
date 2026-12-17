import { useEffect } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { RECYCLE_BIN_RETENTION_DAYS } from "../../../shared/constants";
import { RECYCLE_TYPE_LABELS } from "../logic/recycleService";
import { useBookshelfStore } from "../store/bookshelfStore";
import { formatDateTime } from "./format";

interface RecycleBinPanelProps {
  onClose: () => void;
  /** 恢复成功后通知外层刷新（工作台要重新读取章节和人物） */
  onRestored?: () => void;
  embedded?: boolean;
}

export function RecycleBinPanel({ onClose, onRestored, embedded = false }: RecycleBinPanelProps) {
  const entries = useBookshelfStore((s) => s.recycleEntries);
  const loadRecycleBin = useBookshelfStore((s) => s.loadRecycleBin);
  const restoreEntry = useBookshelfStore((s) => s.restoreEntry);
  const purgeEntry = useBookshelfStore((s) => s.purgeEntry);

  useEffect(() => {
    void loadRecycleBin();
  }, [loadRecycleBin]);

  const restore = async (id: string) => {
    try {
      const entry = await restoreEntry(id);
      showToast(`已恢复${RECYCLE_TYPE_LABELS[entry.itemType]}「${entry.title}」`, "success");
      onRestored?.();
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
  };

  const purge = async (id: string, label: string) => {
    const ok = await confirmDialog({
      title: "彻底删除？",
      message: `「${label}」将被永久删除，无法再恢复。`,
      confirmLabel: "彻底删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await purgeEntry(id);
      showToast("已彻底删除");
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
  };

  return (
    <aside
      className={embedded ? "recycle-panel recycle-panel-embedded" : "recycle-panel"}
      aria-label="回收站"
    >
      <header className="recycle-panel-header">
        <div>
          {embedded ? null : <h2>回收站</h2>}
          <p className="muted">
            删除的小说、章节、人物和设定保留 {RECYCLE_BIN_RETENTION_DAYS} 天，之后自动清理。
          </p>
        </div>
        {embedded ? null : (
          <Button variant="ghost" onClick={onClose} aria-label="关闭回收站">
            关闭
          </Button>
        )}
      </header>
      {entries.length === 0 ? (
        <p className="muted recycle-empty">回收站是空的。</p>
      ) : (
        <ul className="recycle-list">
          {entries.map((entry) => {
            const label = entry.title || "（无标题）";
            return (
              <li key={entry.id} className="recycle-item">
                <div className="recycle-item-main">
                  <span className="recycle-type">{RECYCLE_TYPE_LABELS[entry.itemType]}</span>
                  <strong>{label}</strong>
                  {entry.itemType !== "novel" && entry.novelTitle ? (
                    <span className="muted">《{entry.novelTitle}》</span>
                  ) : null}
                  <div className="muted recycle-time">删除于 {formatDateTime(entry.deletedAt)}</div>
                </div>
                <div className="recycle-item-actions">
                  <Button variant="primary" onClick={() => void restore(entry.id)}>
                    恢复
                  </Button>
                  <Button variant="danger" onClick={() => void purge(entry.id, label)}>
                    彻底删除
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
