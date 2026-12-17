import { getDatabase } from "../db/client";

/**
 * 首页「继续上次写作」（计划书 §4）：记下最后打开的小说章节或雅思作文，以及光标和滚动位置。
 * 只存一条，后打开的覆盖先打开的。存在 app_settings 里，各模块自己决定 targetId 的含义。
 */
export interface LastWriting {
  module: string;
  /** 小说的章节 id、雅思的作文 id */
  targetId: string;
  /** 小说 id 等上级 id；没有时为空串 */
  parentId: string;
  cursor: number;
  scrollTop: number;
  /**
   * 窗口顶端所在位置（文档里的字符位置）和它离那一行顶端的像素数。
   * 小说编辑器只按需排版，没显示过的行高度是估算的，重新打开时按像素滚动会偏几行，所以按位置恢复。
   */
  topPos?: number;
  topOffset?: number;
  updatedAt: string;
}

/** 模块把记录解析成首页卡片要显示的内容；目标已删除时返回 null，卡片就不显示 */
export interface ResumeEntry {
  title: string;
  detail: string;
  path: string;
}

export type ResumeResolver = (record: LastWriting) => Promise<ResumeEntry | null>;

const STORAGE_KEY = "last_writing_v1";
/** 光标、滚动变化后多久写一次；写库本身很快，只是不必每次按键都写 */
export const LAST_WRITING_SAVE_DELAY_MS = 800;

let pending: LastWriting | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

async function write(record: LastWriting): Promise<void> {
  const db = await getDatabase();
  await db.execute(
    "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
    [STORAGE_KEY, JSON.stringify(record), record.updatedAt],
  );
}

/** 记下位置（稍后写入）；离开页面时调用 flushLastWriting 立即写 */
export function rememberLastWriting(record: Omit<LastWriting, "updatedAt">): void {
  pending = { ...record, updatedAt: new Date().toISOString() };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushLastWriting(), LAST_WRITING_SAVE_DELAY_MS);
}

export async function flushLastWriting(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const record = pending;
  pending = null;
  if (!record) return;
  try {
    await write(record);
  } catch (error) {
    console.warn("[resume] 记录上次写作位置失败", error);
  }
}

export function parseLastWriting(raw: string | undefined): LastWriting | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<LastWriting>;
    if (typeof value.module !== "string" || typeof value.targetId !== "string") return null;
    return {
      module: value.module,
      targetId: value.targetId,
      parentId: typeof value.parentId === "string" ? value.parentId : "",
      cursor: Number.isFinite(value.cursor) ? Number(value.cursor) : 0,
      scrollTop: Number.isFinite(value.scrollTop) ? Number(value.scrollTop) : 0,
      ...(Number.isFinite(value.topPos) ? { topPos: Number(value.topPos) } : {}),
      ...(Number.isFinite(value.topOffset) ? { topOffset: Number(value.topOffset) } : {}),
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
    };
  } catch {
    return null;
  }
}

export async function loadLastWriting(): Promise<LastWriting | null> {
  if (pending) return pending;
  const db = await getDatabase();
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [
    STORAGE_KEY,
  ]);
  return parseLastWriting(rows[0]?.value);
}

/** 打开页面时取「要恢复的位置」：只有记录正好是这一条时才返回 */
export async function loadLastWritingFor(
  module: string,
  targetId: string,
): Promise<LastWriting | null> {
  const record = await loadLastWriting();
  return record && record.module === module && record.targetId === targetId ? record : null;
}

export function resetLastWritingForTests(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
}
