import { invoke } from "@tauri-apps/api/core";
import { APP_VERSION } from "../constants";
import { closeDatabaseForReplacement, getDatabase, openTauriDatabaseFile } from "../db/client";
import { LATEST_SCHEMA_VERSION, runMigrations, type SqlDatabase } from "../db/migrate";
import { getAppPaths } from "../files/appFiles";
import { clearAllRecoveryRecords } from "../recovery/recoveryJournal";
import { runBeforeCloseHooks } from "../utils/closeGuard";
import { backupBeforeImport, BACKUP_CONTENTS, scrubBackupDatabase } from "./backupService";
import {
  countImportContents,
  prepareMergedDatabase,
  prepareOverwriteDatabase,
  type CopyCurrentRows,
  type MergeResult,
  type ModuleImportSpec,
} from "./importMerge";
import { createId, nowIso } from "../utils/id";

/**
 * 手动导出 / 导入备份（计划书 §16.2.5）。
 * - 导出：数据库副本（清掉 API Key）+ 封面 + 雅思对话图片 + 清单，打包成一个 zip，存到我选的位置。
 * - 导入：解到临时目录 → 把副本迁移到当前数据结构 → 我选覆盖或合并 → 先自动备份现有数据 →
 *   在副本上做完覆盖 / 合并 → 关闭数据库、整体替换文件、放好图片 → 重新载入。
 *   处理过程只改副本，替换文件前出任何错，现有数据都没有变化。
 */

export interface BackupManifest {
  appVersion?: string;
  schemaVersion: number;
  createdAt?: string;
  kind?: string;
}

export interface StagedImport {
  manifest: BackupManifest;
  counts: Array<{ label: string; count: number }>;
  db: SqlDatabase;
  close: () => Promise<void>;
}

export type ImportMode = "overwrite" | "merge";

let moduleSpecs: ModuleImportSpec[] = [];

/** 应用层启动时登记各模块的合并规则 */
export function setModuleImportSpecs(specs: ModuleImportSpec[]): void {
  moduleSpecs = specs;
}

export function exportFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `打字空间备份-${stamp}.zip`;
}

export async function exportBackupTo(destPath: string): Promise<void> {
  const dbPath = await invoke<string>("export_prepare");
  const db = await getDatabase();
  // VACUUM INTO 读的是已提交的全部内容，包括还没写回主文件的 WAL，导出不会漏掉刚保存的数据
  await db.execute("VACUUM INTO $1", [dbPath]);
  await scrubBackupDatabase(dbPath);
  const manifest = {
    appVersion: APP_VERSION,
    schemaVersion: LATEST_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    kind: "export",
    contents: BACKUP_CONTENTS,
    apiKeysIncluded: false,
  };
  await invoke("export_finalize", {
    manifestJson: JSON.stringify(manifest, null, 2),
    destPath,
  });
}

export function parseManifest(json: string): BackupManifest {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error("备份清单无法读取，这份备份可能已损坏");
  }
  const schemaVersion = (value as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error("备份清单缺少数据版本，这不是本软件的备份");
  }
  if (schemaVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `这份备份来自更新版本的软件（数据第 ${schemaVersion} 版，本软件只认到第 ${LATEST_SCHEMA_VERSION} 版），请先升级软件再导入。`,
    );
  }
  return value as BackupManifest;
}

async function openStaged(staging: {
  databasePath: string;
  manifestJson: string;
}): Promise<StagedImport> {
  const manifest = parseManifest(staging.manifestJson);
  const { db, close } = await openTauriDatabaseFile(staging.databasePath);
  try {
    await runMigrations(db);
    const counts = await countImportContents(db, moduleSpecs);
    return { manifest, counts, db, close };
  } catch (error) {
    await close().catch(() => undefined);
    await invoke("import_cleanup").catch(() => undefined);
    throw error;
  }
}

/** 选好的 zip 文件 → 临时目录里迁移好的副本 */
export async function stageImportFromFile(path: string): Promise<StagedImport> {
  return openStaged(await invoke("import_extract", { sourcePath: path }));
}

/** 本机「backups」里的某份备份 → 临时目录里迁移好的副本（原备份不动） */
export async function stageImportFromBackup(name: string): Promise<StagedImport> {
  return openStaged(await invoke("import_from_backup", { name }));
}

export async function cancelImport(staged: StagedImport): Promise<void> {
  await staged.close().catch(() => undefined);
  await invoke("import_cleanup").catch(() => undefined);
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** 桌面端：在副本的同一个连接上 ATTACH 主数据库，一条命令插完全部行 */
function attachCopier(staged: SqlDatabase, mainPath: string): CopyCurrentRows {
  return async (tables) => {
    const statements = [`ATTACH DATABASE ${sqlString(mainPath)} AS cur`];
    for (const { table, columns } of tables) {
      const list = columns.join(", ");
      statements.push(`INSERT INTO main.${table} (${list}) SELECT ${list} FROM cur.${table}`);
    }
    statements.push("DETACH DATABASE cur");
    await staged.execute(statements.join(";\n"));
  };
}

export interface ImportOutcome {
  mode: ImportMode;
  preImportBackup: string | null;
  merge: MergeResult | null;
  /** 数据库已替换，但图片没有全部放好时的说明 */
  fileWarning: string | null;
}

/**
 * 执行导入。先像关窗一样写完未保存内容并停止 AI 请求；有内容保存失败就不导入。
 * 成功后数据库已关闭，调用方必须重新载入页面。
 */
export async function applyImport(staged: StagedImport, mode: ImportMode): Promise<ImportOutcome> {
  const problems = await runBeforeCloseHooks();
  if (problems.length > 0) {
    throw new Error(`有内容没能保存（${problems.map((p) => p.label).join("、")}），已取消导入。`);
  }
  const backup = await backupBeforeImport();
  const current = await getDatabase();
  let merge: MergeResult | null = null;
  if (mode === "overwrite") {
    await prepareOverwriteDatabase(staged.db, current);
  } else {
    const paths = await getAppPaths();
    if (!paths) throw new Error("无法确定数据目录");
    merge = await prepareMergedDatabase(staged.db, current, moduleSpecs, {
      newId: createId,
      now: nowIso,
      copyCurrentRows: attachCopier(staged.db, paths.databaseFile),
    });
  }
  await staged.close();
  // 先关掉主库和副本的连接，Windows 才允许改名替换文件；关连接之后出任何错都重新打开，界面才能继续用
  await closeDatabaseForReplacement();
  try {
    await invoke("import_swap_database");
  } catch (error) {
    await getDatabase().catch(() => undefined);
    throw error;
  }
  // 数据库已经换好：图片出错不再算导入失败，只提示
  let fileWarning: string | null = null;
  try {
    await invoke("import_apply_files", {
      overwrite: mode === "overwrite",
      copies: merge?.fileCopies ?? [],
    });
  } catch (error) {
    fileWarning = error instanceof Error ? error.message : String(error);
  }
  await invoke("import_cleanup").catch(() => undefined);
  await clearAllRecoveryRecords().catch(() => undefined);
  return {
    mode,
    preImportBackup: backup.status === "created" ? backup.name : null,
    merge,
    fileWarning,
  };
}
