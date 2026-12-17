import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../utils/isTauri";

/**
 * 异常退出恢复记录（计划书 §16.2.7）。
 *
 * 编辑中还没写进数据库的内容，停止输入很短时间后另存一份到数据目录的 recovery/（与数据库分开），
 * 写进数据库后立即删除。所以下次启动时还在的记录，就是上次没来得及保存的内容：
 * 软件崩溃、被强制结束、断电，或者关窗时保存失败、选了「关闭，下次打开时恢复」。
 * 各模块在启动时按 module 认领自己的记录并写回数据库（见 runCrashRecovery）。
 */

export interface RecoveryTarget {
  /** 文件名用的键，只能含字母、数字、点、下划线、连字符 */
  key: string;
  module: string;
  kind: string;
  targetId: string;
}

export interface RecoveryEntry extends RecoveryTarget {
  content: string;
  /** 最后一次输入的时间；数据库里晚于此时的保存已包含这份内容 */
  editedAt: string;
}

export interface RecoveryBackend {
  write: (key: string, json: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
  list: () => Promise<Array<{ key: string; json: string }>>;
}

/** 停止输入后多久写恢复记录；比自动保存（约 1 秒）短，崩溃时丢得更少 */
export const RECOVERY_WRITE_DELAY_MS = 300;

function createMemoryBackend(): RecoveryBackend {
  const files = new Map<string, string>();
  return {
    write: async (key, json) => {
      files.set(key, json);
    },
    remove: async (key) => {
      files.delete(key);
    },
    list: async () => [...files].map(([key, json]) => ({ key, json })),
  };
}

const tauriBackend: RecoveryBackend = {
  write: (key, json) => invoke("recovery_write", { key, json }),
  remove: (key) => invoke("recovery_remove", { key }),
  list: () => invoke<Array<{ key: string; json: string }>>("recovery_list"),
};

let backend: RecoveryBackend | null = null;

function getBackend(): RecoveryBackend {
  // 浏览器预览的数据库在内存里，恢复记录也只放内存
  backend ??= isTauriRuntime() ? tauriBackend : createMemoryBackend();
  return backend;
}

interface Slot {
  target: RecoveryTarget;
  read: () => string;
  editedAt: string;
  timer: ReturnType<typeof setTimeout> | null;
  /** 已经成功写进恢复记录的内容 */
  persisted: string | null;
  chain: Promise<void>;
}

const slots = new Map<string, Slot>();

function writeSlot(slot: Slot): Promise<void> {
  if (slot.timer) clearTimeout(slot.timer);
  slot.timer = null;
  const run = async () => {
    if (slots.get(slot.target.key) !== slot) return;
    const content = slot.read();
    if (content === slot.persisted) return;
    const entry: RecoveryEntry = { ...slot.target, content, editedAt: slot.editedAt };
    try {
      await getBackend().write(slot.target.key, JSON.stringify(entry));
      slot.persisted = content;
    } catch (error) {
      console.warn("[recovery] 写恢复记录失败", error);
    }
  };
  slot.chain = slot.chain.then(run, run);
  return slot.chain;
}

/**
 * 记下一份未保存的内容。`content` 可以是取值函数（大段正文在真正写入时才取，避免每次按键都复制）；
 * 取值函数必须一直能取到这条内容的最新值。
 */
export function recordUnsaved(target: RecoveryTarget, content: string | (() => string)): void {
  const read = typeof content === "string" ? () => content : content;
  let slot = slots.get(target.key);
  if (!slot) {
    slot = { target, read, editedAt: "", timer: null, persisted: null, chain: Promise.resolve() };
    slots.set(target.key, slot);
  }
  slot.read = read;
  slot.editedAt = new Date().toISOString();
  if (slot.timer) clearTimeout(slot.timer);
  const current = slot;
  slot.timer = setTimeout(() => void writeSlot(current), RECOVERY_WRITE_DELAY_MS);
}

/** 把取值函数换成固定内容（编辑器销毁前调用，之后仍能写入或判断） */
export function freezeUnsaved(key: string): void {
  const slot = slots.get(key);
  if (!slot) return;
  const value = slot.read();
  slot.read = () => value;
}

async function removeSlot(key: string): Promise<void> {
  const slot = slots.get(key);
  if (slot?.timer) clearTimeout(slot.timer);
  slots.delete(key);
  const previous = slot?.chain ?? Promise.resolve();
  await previous.catch(() => undefined);
  try {
    await getBackend().remove(key);
  } catch (error) {
    console.warn("[recovery] 删除恢复记录失败", error);
  }
  // 删除期间又有新输入并已写入：那份文件刚被删掉，重新写一次
  const newer = slots.get(key);
  if (newer && newer.persisted !== null) {
    newer.persisted = null;
    void writeSlot(newer);
  }
}

/** 内容已写进数据库：保存的就是最新内容时删除恢复记录；保存期间又改过则保留 */
export function markSaved(key: string, savedContent: string): Promise<void> {
  const slot = slots.get(key);
  if (slot && slot.read() !== savedContent) return Promise.resolve();
  return removeSlot(key);
}

/** 放弃未保存内容：删除恢复记录，下次启动不再恢复 */
export function discardUnsaved(key: string): Promise<void> {
  return removeSlot(key);
}

/** 立即写入这些键的恢复记录；全部写成功（下次启动能恢复）时返回 true */
export async function flushUnsaved(keys: string[]): Promise<boolean> {
  let ok = true;
  for (const key of keys) {
    const slot = slots.get(key);
    if (!slot) {
      ok = false;
      continue;
    }
    await writeSlot(slot);
    if (slot.persisted !== slot.read()) ok = false;
  }
  return ok;
}

export function hasUnsavedRecord(key: string): boolean {
  return slots.has(key);
}

export function parseRecoveryEntry(json: string): RecoveryEntry | null {
  try {
    const value = JSON.parse(json) as Partial<RecoveryEntry>;
    if (
      typeof value.key === "string" &&
      typeof value.module === "string" &&
      typeof value.kind === "string" &&
      typeof value.targetId === "string" &&
      typeof value.content === "string" &&
      typeof value.editedAt === "string"
    ) {
      return value as RecoveryEntry;
    }
  } catch {
    // 写到一半的文件：丢弃
  }
  return null;
}

export type RecoveryOutcome = { status: "restored"; label: string } | { status: "skipped" };
export type RecoveryHandler = (entry: RecoveryEntry) => Promise<RecoveryOutcome>;

export interface CrashRecoveryReport {
  restored: string[];
  failed: string[];
}

/**
 * 启动时调用：把上次留下的恢复记录交给对应模块写回数据库。
 * 写回成功或无需写回（数据库已是最新、条目已不存在）的记录删除；写回失败的保留，下次启动再试。
 */
export async function runCrashRecovery(
  handlers: Record<string, RecoveryHandler | undefined>,
): Promise<CrashRecoveryReport> {
  const report: CrashRecoveryReport = { restored: [], failed: [] };
  const files = await getBackend().list();
  for (const file of files) {
    const entry = parseRecoveryEntry(file.json);
    const handler = entry ? handlers[entry.module] : undefined;
    if (!entry || !handler) {
      await getBackend()
        .remove(file.key)
        .catch(() => undefined);
      continue;
    }
    try {
      const outcome = await handler(entry);
      if (outcome.status === "restored") report.restored.push(outcome.label);
      await getBackend().remove(file.key);
    } catch (error) {
      console.warn("[recovery] 恢复失败", entry.key, error);
      report.failed.push(entry.key);
    }
  }
  return report;
}

/** 导入备份前清空：旧数据的未保存内容不能写进导入后的数据 */
export async function clearAllRecoveryRecords(): Promise<void> {
  for (const slot of slots.values()) if (slot.timer) clearTimeout(slot.timer);
  slots.clear();
  for (const file of await getBackend().list()) {
    await getBackend()
      .remove(file.key)
      .catch(() => undefined);
  }
}

/** 数据库里的版本是否已经包含这份恢复记录（内容相同，或在最后一次输入之后又保存过） */
export function isRecoveryStale(entry: RecoveryEntry, dbContent: string, dbUpdatedAt: string) {
  return dbContent === entry.content || dbUpdatedAt > entry.editedAt;
}

export function setRecoveryBackendForTests(next: RecoveryBackend | null): void {
  for (const slot of slots.values()) if (slot.timer) clearTimeout(slot.timer);
  slots.clear();
  backend = next;
}

export { createMemoryBackend as createMemoryRecoveryBackend };
