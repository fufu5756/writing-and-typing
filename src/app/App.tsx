import { useEffect, useState } from "react";
import { RouterProvider } from "react-router-dom";
import { runDailyBackupIfNeeded } from "../shared/backup/backupService";
import { setModuleImportSpecs } from "../shared/backup/transferService";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../shared/components/feedback/feedbackStore";
import { getDatabase } from "../shared/db/client";
import { MigrationBackupError } from "../shared/db/migrate";
import { runCrashRecovery, type CrashRecoveryReport } from "../shared/recovery/recoveryJournal";
import { useSettingsStore } from "../shared/settings/settingsStore";
import { installCloseCoordinator } from "../shared/utils/closeGuard";
import { APP_MODULES } from "./modules";
import { IMPORT_SPECS } from "./importSpecs";
import { createAppRouter } from "./router";
import { ThemeController } from "../shared/theme/ThemeController";
import "../styles/dark.css";

setModuleImportSpecs(IMPORT_SPECS);

/**
 * 启动后台任务：先做每日备份（备份里还保留着即将过期的回收站条目），再执行各模块的启动钩子。
 * 失败只提示，不阻塞使用。
 */
async function runStartupTasks(): Promise<void> {
  try {
    await runDailyBackupIfNeeded();
  } catch (error) {
    showToast(`今日自动备份失败：${errorMessage(error)}`, "error");
  }
  for (const mod of APP_MODULES) {
    try {
      await mod.onStartup?.();
    } catch (error) {
      console.warn(`[startup:${mod.id}]`, error);
    }
  }
}

let recoveryRun: Promise<CrashRecoveryReport> | null = null;

/**
 * 在打开任何编辑页面之前写回上次没保存的内容；失败只记日志，留到下次启动再试。
 * 每次载入只执行一次：启动副作用可能被执行两次（开发模式的 StrictMode），两次同时写回会多存一份快照。
 */
function recoverUnsavedContent(): Promise<CrashRecoveryReport> {
  recoveryRun ??= runCrashRecovery(
    Object.fromEntries(APP_MODULES.map((mod) => [mod.id, mod.recoverUnsaved])),
  ).catch((error: unknown) => {
    console.warn("[recovery]", error);
    return { restored: [], failed: [] };
  });
  return recoveryRun;
}

function announceRecovery(report: CrashRecoveryReport): void {
  if (report.restored.length > 0) {
    void confirmDialog({
      title: "已恢复上次没保存的内容",
      message:
        `上次软件没有正常保存就关闭了，已把以下内容恢复到最后一次输入时的样子：${report.restored.join("、")}。` +
        "小说章节恢复前的版本已存为快照，可在「版本历史」里找回。",
      confirmLabel: "知道了",
      hideCancel: true,
    });
  }
  if (report.failed.length > 0) {
    showToast(
      `有 ${report.failed.length} 处上次没保存的内容暂时没能恢复，下次启动会再试。`,
      "error",
    );
  }
}

interface BootError {
  title: string;
  message: string;
}

export function App() {
  const loadSettings = useSettingsStore((s) => s.load);
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<BootError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await getDatabase();
        await loadSettings();
        const recovery = await recoverUnsavedContent();
        if (!cancelled) {
          setReady(true);
          announceRecovery(recovery);
          void runStartupTasks();
        }
      } catch (error) {
        if (!cancelled) {
          setBootError({
            title: error instanceof MigrationBackupError ? "数据升级已暂停" : "启动失败",
            message: errorMessage(error),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSettings, attempt]);

  if (bootError) {
    return (
      <div className="boot-error" role="alert">
        <h1>{bootError.title}</h1>
        <p>{bootError.message}</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setBootError(null);
            setAttempt((value) => value + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="boot-loading">
        <p>正在初始化本地数据…</p>
      </div>
    );
  }

  return <ReadyApp />;
}

function ReadyApp() {
  const [router] = useState(createAppRouter);
  useEffect(() => installCloseCoordinator(), []);
  return (
    <>
      <ThemeController />
      <RouterProvider router={router} />
    </>
  );
}
