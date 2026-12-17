import { useEffect, useState } from "react";
import { backupNow } from "../backup/backupService";
import {
  exportBackupTo,
  exportFileName,
  stageImportFromBackup,
  stageImportFromFile,
  type StagedImport,
} from "../backup/transferService";
import { Button } from "../components/Button";
import { errorMessage, showToast } from "../components/feedback/feedbackStore";
import { BACKUP_KEEP_DAILY, BACKUP_KEEP_WEEKLY } from "../constants";
import { ImportBackupDialog } from "./ImportBackupDialog";
import {
  canUseFileSystem,
  chooseOpenPath,
  chooseSavePath,
  getAppPaths,
  listBackups,
  openDataDirectory,
  type AppPaths,
  type BackupEntry,
} from "../files/appFiles";

const BACKUP_FILTER = { name: "打字空间备份", extensions: ["zip"] };

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * §16.1 / §16.2.4 / §16.2.5：数据目录路径、打开数据文件夹、自动备份状态与「立即备份」、
 * 手动导出和导入备份（含从本机的某份自动备份恢复）。
 */
export function DataSafetySection() {
  const [paths, setPaths] = useState<AppPaths | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [transferBusy, setTransferBusy] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    source: string;
    staged: StagedImport;
  } | null>(null);
  const [showAllBackups, setShowAllBackups] = useState(false);
  const desktop = canUseFileSystem();

  const refresh = async () => {
    if (!desktop) return;
    try {
      setPaths(await getAppPaths());
      setBackups(await listBackups());
    } catch (error) {
      showToast(`读取数据目录失败：${errorMessage(error)}`, "error");
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!desktop) {
    return (
      <section className="settings-section">
        <h2>数据与备份</h2>
        <p className="muted">
          当前为浏览器预览模式：数据只在内存中，刷新即清空，不做自动备份。请在桌面应用（npm run
          tauri dev）中使用。
        </p>
      </section>
    );
  }

  const latest = backups.at(-1);
  const listed = showAllBackups ? [...backups].reverse() : [...backups].reverse().slice(0, 5);

  const startImport = async (source: string, stage: () => Promise<StagedImport>) => {
    setTransferBusy("正在读取备份…");
    try {
      setPendingImport({ source, staged: await stage() });
    } catch (error) {
      showToast(`无法导入：${errorMessage(error)}`, "error");
    } finally {
      setTransferBusy(null);
    }
  };

  return (
    <section className="settings-section">
      <h2>数据与备份</h2>
      <label className="field">
        <span>数据目录</span>
        <div className="field-row">
          <input readOnly value={paths?.dataDir ?? "读取中…"} />
          <Button
            onClick={() =>
              openDataDirectory().catch((error: unknown) => showToast(errorMessage(error), "error"))
            }
          >
            打开数据文件夹
          </Button>
        </div>
      </label>
      <p className="muted">
        每天首次启动时自动备份数据库、小说封面和雅思对话图片到「backups」文件夹，保留最近{" "}
        {BACKUP_KEEP_DAILY} 份每日备份和最近 {BACKUP_KEEP_WEEKLY}{" "}
        份每周备份；软件升级数据库结构前、导入备份前也会先备份一次（名字以 premigration、preimport
        结尾）。「立即备份」、升级前和导入前的备份不会被自动清理。备份中不包含 API Key。
      </p>
      <div className="field-row">
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const result = await backupNow();
              if (result.status === "created") showToast(`已备份：${result.name}`, "success");
              await refresh();
            } catch (error) {
              showToast(`备份失败：${errorMessage(error)}`, "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "备份中…" : "立即备份"}
        </Button>
        <span className="muted">
          {latest ? `最近一次：${latest.name}（共 ${backups.length} 份）` : "还没有备份"}
        </span>
      </div>

      <h3 className="settings-subtitle">导出与导入</h3>
      <p className="muted">
        「导出备份」把全部数据（不含 API Key）打包成一个 zip
        文件，存到你选的位置，可以拷到别的电脑。
        「导入备份」读取这样的文件，或下面列出的本机备份；导入前会先自动备份现有数据，并让你选择覆盖还是合并。
      </p>
      <div className="field-row">
        <Button
          disabled={transferBusy !== null}
          onClick={async () => {
            const dest = await chooseSavePath(exportFileName(), BACKUP_FILTER).catch(() => null);
            if (!dest) return;
            setTransferBusy("正在导出…");
            try {
              await exportBackupTo(dest);
              showToast(`已导出到 ${dest}`, "success");
            } catch (error) {
              showToast(`导出失败：${errorMessage(error)}`, "error");
            } finally {
              setTransferBusy(null);
            }
          }}
        >
          导出备份…
        </Button>
        <Button
          disabled={transferBusy !== null}
          onClick={async () => {
            const source = await chooseOpenPath(BACKUP_FILTER).catch(() => null);
            if (source) await startImport(source, () => stageImportFromFile(source));
          }}
        >
          导入备份…
        </Button>
        {transferBusy ? <span className="muted">{transferBusy}</span> : null}
      </div>
      {backups.length > 0 ? (
        <ul className="backup-list" aria-label="本机备份">
          {listed.map((entry) => (
            <li key={entry.name}>
              <span className="backup-name">{entry.name}</span>
              <span className="muted">{formatSize(entry.sizeBytes)}</span>
              <Button
                variant="ghost"
                disabled={transferBusy !== null}
                onClick={() =>
                  void startImport(`本机备份 ${entry.name}`, () =>
                    stageImportFromBackup(entry.name),
                  )
                }
              >
                从这份恢复…
              </Button>
            </li>
          ))}
          {backups.length > 5 ? (
            <li>
              <Button variant="ghost" onClick={() => setShowAllBackups(!showAllBackups)}>
                {showAllBackups ? "只显示最近 5 份" : `显示全部 ${backups.length} 份`}
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {pendingImport ? (
        <ImportBackupDialog
          source={pendingImport.source}
          staged={pendingImport.staged}
          onClose={() => {
            setPendingImport(null);
            void refresh();
          }}
        />
      ) : null}
    </section>
  );
}
