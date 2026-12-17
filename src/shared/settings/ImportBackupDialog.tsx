import { useState } from "react";
import {
  applyImport,
  cancelImport,
  type ImportMode,
  type ImportOutcome,
  type StagedImport,
} from "../backup/transferService";
import { Button } from "../components/Button";
import { errorMessage } from "../components/feedback/feedbackStore";

function formatTime(iso: string | undefined): string {
  if (!iso) return "未知";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("zh-CN", { hour12: false });
}

function outcomeText(outcome: ImportOutcome): string {
  const backup = outcome.preImportBackup
    ? `导入前的数据已自动备份为「${outcome.preImportBackup}」。`
    : "";
  const warning = outcome.fileWarning ? `部分图片没有复制成功：${outcome.fileWarning}。` : "";
  if (outcome.mode === "overwrite") return `已用备份里的数据替换现有数据。${warning}${backup}`;
  const merge = outcome.merge;
  const copies =
    merge && merge.copies > 0
      ? `其中 ${merge.copies} 项两边都有但内容不同，另存为「（导入的副本）」。`
      : "";
  return `已把备份合并进现有数据。${copies}${warning}${backup}`;
}

/**
 * 导入备份确认框（§16.2.5）：显示备份内容，选择覆盖或合并，确认后执行。完成后重新载入软件。
 */
export function ImportBackupDialog({
  source,
  staged,
  onClose,
}: {
  source: string;
  staged: StagedImport;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<ImportMode>("merge");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = error !== null;
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);

  const cancel = async () => {
    await cancelImport(staged);
    onClose();
  };

  if (outcome) {
    return (
      <div className="dialog-backdrop">
        <div className="dialog import-dialog" role="dialog" aria-modal="true">
          <h2 className="dialog-title">导入完成</h2>
          <p className="dialog-message">{outcomeText(outcome)}软件将重新载入以显示导入后的数据。</p>
          <div className="dialog-actions">
            <Button variant="primary" onClick={() => window.location.reload()}>
              重新载入
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="dialog-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) void cancel();
      }}
    >
      <div
        className="dialog import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
      >
        <h2 id="import-title" className="dialog-title">
          导入备份
        </h2>
        <p className="import-source" title={source}>
          {source}
        </p>
        <p className="muted">
          备份时间：{formatTime(staged.manifest.createdAt)} · 软件版本{" "}
          {staged.manifest.appVersion ?? "未知"} · 数据第 {staged.manifest.schemaVersion} 版
        </p>
        <ul className="import-counts">
          {staged.counts.map((item) => (
            <li key={item.label}>
              {item.label} <strong>{item.count}</strong>
            </li>
          ))}
        </ul>
        <fieldset className="import-modes" disabled={busy}>
          <label>
            <input
              type="radio"
              name="import-mode"
              checked={mode === "merge"}
              onChange={() => setMode("merge")}
            />
            <span>
              <strong>合并（推荐）</strong>
              ：保留现有数据，补上备份里有而现在没有的内容；同一项两边内容不同时，备份里的那份另存为「（导入的副本）」。设置和
              API Key 保持现在的。
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="import-mode"
              checked={mode === "overwrite"}
              onChange={() => setMode("overwrite")}
            />
            <span>
              <strong>覆盖</strong>：用备份里的数据<strong>替换</strong>
              现有的全部数据（小说、打字记录、横线本、雅思作文、设置），只保留现在的 API Key。
            </span>
          </label>
        </fieldset>
        <p className="muted">
          导入前会先把现有数据自动备份一次（名字以 preimport
          结尾），导入后不满意可以再从那份备份导入。 正在进行的 AI 回复会停止并保存已生成的部分。
        </p>
        {error ? <p className="import-error">{error}</p> : null}
        <div className="dialog-actions">
          <Button variant="ghost" disabled={busy} onClick={() => void cancel()}>
            {failed ? "关闭" : "取消"}
          </Button>
          {failed ? null : (
            <Button
              variant={mode === "overwrite" ? "danger" : "primary"}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  setOutcome(await applyImport(staged, mode));
                } catch (err) {
                  setError(`导入失败，现有数据没有改动：${errorMessage(err)}`);
                  setBusy(false);
                }
              }}
            >
              {busy ? "导入中…" : mode === "overwrite" ? "覆盖导入" : "合并导入"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
