import { APP_VERSION } from "../constants";
import { getDatabase } from "../db/client";
import { LATEST_SCHEMA_VERSION, type SqlDatabase } from "../db/migrate";
import * as files from "../files/appFiles";
import { SETTINGS_STORAGE_KEY, stripSecretsFromSettingsJson } from "../settings/settingsRepository";
import {
  type BackupNameSuffix,
  formatBackupName,
  hasBackupOnDate,
  localDateKey,
  selectBackupsToDelete,
} from "./backupPolicy";

/** pre-migration / pre-import：数据库升级前、导入备份前的备份，不论当天是否已有每日备份都要做 */
export type BackupKind = "daily" | "manual" | "pre-migration" | "pre-import";

const NAME_SUFFIX: Record<BackupKind, BackupNameSuffix | undefined> = {
  daily: undefined,
  manual: "manual",
  "pre-migration": "premigration",
  "pre-import": "preimport",
};

/** 备份目录里的内容；图片目录由桌面后端在 finalize 时复制 */
export const BACKUP_CONTENTS = ["typing_suite.db", "covers/", "ielts-images/"];

export interface BackupDeps {
  now: () => Date;
  listBackupNames: () => Promise<string[]>;
  prepare: (name: string) => Promise<string>;
  /** 把当前数据库完整复制到 targetPath */
  copyDatabase: (targetPath: string) => Promise<void>;
  /** 清除副本中的 API Key（§16.3.7） */
  scrubSecrets: (targetPath: string) => Promise<void>;
  finalize: (name: string, manifestJson: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
}

export type BackupResult =
  | { status: "created"; name: string; pruned: string[] }
  | { status: "skipped"; reason: "already-today" | "unsupported" };

/**
 * 创建一份备份并按保留规则清理旧备份。
 * 任一步失败都删除半成品目录（其中的数据库副本可能还没清掉 API Key），再把错误抛给调用方。
 */
export async function createBackup(
  kind: BackupKind,
  deps: BackupDeps,
  schemaVersion: number = LATEST_SCHEMA_VERSION,
): Promise<BackupResult> {
  const now = deps.now();
  const existing = await deps.listBackupNames();
  if (kind === "daily" && hasBackupOnDate(existing, localDateKey(now))) {
    return { status: "skipped", reason: "already-today" };
  }

  const name = formatBackupName(now, APP_VERSION, schemaVersion, NAME_SUFFIX[kind]);
  const targetPath = await deps.prepare(name);
  try {
    await deps.copyDatabase(targetPath);
    await deps.scrubSecrets(targetPath);
    const manifest = {
      appVersion: APP_VERSION,
      schemaVersion,
      createdAt: now.toISOString(),
      kind,
      contents: BACKUP_CONTENTS,
      apiKeysIncluded: false,
    };
    await deps.finalize(name, JSON.stringify(manifest, null, 2));
  } catch (error) {
    await deps.remove(`${name}.partial`).catch(() => undefined);
    throw error;
  }

  const pruned = selectBackupsToDelete([...existing, name]);
  for (const oldName of pruned) {
    await deps.remove(oldName);
  }
  return { status: "created", name, pruned };
}

export async function scrubBackupDatabase(targetPath: string): Promise<void> {
  const Database = (await import("@tauri-apps/plugin-sql")).default;
  // 绝对路径会替换掉插件默认的数据目录前缀
  const backupDb = await Database.load(`sqlite:${targetPath}`);
  try {
    const rows = await backupDb.select<Array<{ value: string }>>(
      "SELECT value FROM app_settings WHERE key = $1",
      [SETTINGS_STORAGE_KEY],
    );
    const raw = rows[0]?.value;
    if (raw !== undefined) {
      const cleaned = stripSecretsFromSettingsJson(raw);
      if (cleaned === null) {
        await backupDb.execute("DELETE FROM app_settings WHERE key = $1", [SETTINGS_STORAGE_KEY]);
      } else {
        await backupDb.execute("UPDATE app_settings SET value = $1 WHERE key = $2", [
          cleaned,
          SETTINGS_STORAGE_KEY,
        ]);
      }
    }
    // 重建文件，旧值所在的空闲页不会残留在备份里
    await backupDb.execute("VACUUM");
  } finally {
    // 必须指明连接名：不带参数的 close() 会关闭所有连接池，包括应用正在用的主数据库
    await backupDb.close(backupDb.path);
  }
}

/** `source` 默认是已迁移好的主数据库；升级前备份传入尚未迁移的连接，避免等待迁移完成而互相卡住 */
export function createTauriBackupDeps(
  source: () => Promise<SqlDatabase> = getDatabase,
): BackupDeps {
  return {
    now: () => new Date(),
    listBackupNames: async () => (await files.listBackups()).map((entry) => entry.name),
    prepare: files.prepareBackup,
    copyDatabase: async (targetPath) => {
      const db = await source();
      // 与手动导出相同：VACUUM INTO 包含尚未 checkpoint 的 WAL 内容
      await db.execute("VACUUM INTO $1", [targetPath]);
    },
    scrubSecrets: scrubBackupDatabase,
    finalize: files.finalizeBackup,
    remove: files.deleteBackup,
  };
}

/** 每天首次启动时备份一次；浏览器预览没有磁盘，直接跳过 */
export async function runDailyBackupIfNeeded(): Promise<BackupResult> {
  if (!files.canUseFileSystem()) return { status: "skipped", reason: "unsupported" };
  return createBackup("daily", createTauriBackupDeps());
}

/** 数据库升级前调用；失败时抛错，调用方据此放弃本次升级 */
export async function backupBeforeMigration(
  db: SqlDatabase,
  fromSchemaVersion: number,
): Promise<BackupResult> {
  return createBackup(
    "pre-migration",
    createTauriBackupDeps(async () => db),
    fromSchemaVersion,
  );
}

/** 导入备份前调用；失败时抛错，调用方据此放弃导入 */
export async function backupBeforeImport(): Promise<BackupResult> {
  return createBackup("pre-import", createTauriBackupDeps());
}

export async function backupNow(): Promise<BackupResult> {
  if (!files.canUseFileSystem()) return { status: "skipped", reason: "unsupported" };
  return createBackup("manual", createTauriBackupDeps());
}
