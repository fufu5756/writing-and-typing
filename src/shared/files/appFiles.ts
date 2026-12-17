import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../utils/isTauri";

/** 桌面端文件操作（封面、雅思对话图片、备份、数据目录）的统一入口；浏览器预览下图片存在内存里，不写磁盘 */

export interface AppPaths {
  dataDir: string;
  databaseFile: string;
  coversDir: string;
  backupsDir: string;
}

export interface BackupEntry {
  name: string;
  sizeBytes: number;
}

const previewCovers = new Map<string, string>();
const previewIeltsImages = new Map<string, string>();

export function canUseFileSystem(): boolean {
  return isTauriRuntime();
}

export async function getAppPaths(): Promise<AppPaths | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AppPaths>("app_paths");
}

export async function writeCoverFile(fileName: string, dataBase64: string): Promise<void> {
  if (!isTauriRuntime()) {
    previewCovers.set(fileName, dataBase64);
    return;
  }
  await invoke("cover_write", { fileName, dataBase64 });
}

export async function readCoverFile(fileName: string): Promise<string | null> {
  if (!isTauriRuntime()) return previewCovers.get(fileName) ?? null;
  return invoke<string | null>("cover_read", { fileName });
}

export async function deleteCoverFile(fileName: string): Promise<void> {
  if (!isTauriRuntime()) {
    previewCovers.delete(fileName);
    return;
  }
  await invoke("cover_delete", { fileName });
}

export async function writeIeltsImageFile(fileName: string, dataBase64: string): Promise<void> {
  if (!isTauriRuntime()) {
    previewIeltsImages.set(fileName, dataBase64);
    return;
  }
  await invoke("ielts_image_write", { fileName, dataBase64 });
}

export async function readIeltsImageFile(fileName: string): Promise<string | null> {
  if (!isTauriRuntime()) return previewIeltsImages.get(fileName) ?? null;
  return invoke<string | null>("ielts_image_read", { fileName });
}

export async function deleteIeltsImageFile(fileName: string): Promise<void> {
  if (!isTauriRuntime()) {
    previewIeltsImages.delete(fileName);
    return;
  }
  await invoke("ielts_image_delete", { fileName });
}

export async function listBackups(): Promise<BackupEntry[]> {
  return invoke<BackupEntry[]>("backup_list");
}

/** 返回数据库副本应写入的绝对路径 */
export async function prepareBackup(name: string): Promise<string> {
  return invoke<string>("backup_prepare", { name });
}

export async function finalizeBackup(name: string, manifestJson: string): Promise<void> {
  await invoke("backup_finalize", { name, manifestJson });
}

export async function deleteBackup(name: string): Promise<void> {
  await invoke("backup_delete", { name });
}

export async function openDataDirectory(): Promise<void> {
  await invoke("open_data_dir");
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

/** 系统「另存为」对话框；取消时返回 null */
export async function chooseSavePath(
  defaultName: string,
  filter: FileFilter,
): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ defaultPath: defaultName, filters: [filter] });
}

/** 系统「打开」对话框，选一个文件；取消时返回 null */
export async function chooseOpenPath(filter: FileFilter): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ multiple: false, directory: false, filters: [filter] });
  return typeof picked === "string" ? picked : null;
}

/**
 * 作品导出（§16.2.6）：让我选位置后写入 UTF-8 文本。浏览器预览改为下载。
 * 返回保存的路径（浏览器里是文件名）；取消时返回 null。
 */
export async function saveTextFile(
  defaultName: string,
  content: string,
  filter: FileFilter,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = defaultName;
    link.click();
    URL.revokeObjectURL(url);
    return defaultName;
  }
  const path = await chooseSavePath(defaultName, filter);
  if (!path) return null;
  await invoke("export_text_file", { destPath: path, content });
  return path;
}
