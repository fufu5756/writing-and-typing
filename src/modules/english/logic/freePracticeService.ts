import { RECYCLE_BIN_RETENTION_DAYS } from "../../../shared/constants";
import { DEFAULT_NOTEBOOK_ID } from "../constants";
import {
  deletePageRow,
  insertPageRow,
  listPageRows,
  purgePagesDeletedBefore,
  setPageDeletedAt,
  updatePageContentRow,
} from "../data/freePracticeRepository";
import {
  FREE_PRACTICE_PREFS_KEY,
  readEnglishSetting,
  writeEnglishSetting,
} from "../data/typingPrefsRepository";
import type { FreePracticePage, FreePracticePrefs, PaperFont, PaperSize } from "../types";
import { DEFAULT_PAPER_FONT, DEFAULT_PAPER_SIZE, PAPER_FONTS, PAPER_SIZES } from "./ruledPaper";

const DAY_MS = 86_400_000;

// 「查页数再建页」必须一次只跑一个，否则同时打开两次会各建一个第 1 页
let pageCreation: Promise<unknown> = Promise.resolve();

function serializePageCreation<T>(task: () => Promise<T>): Promise<T> {
  const result = pageCreation.then(task);
  pageCreation = result.catch(() => undefined);
  return result;
}

/** 横线本的全部页（按页码）；一页都没有时先建第 1 页，打开就能写 */
export function openNotebook(
  notebookId: string = DEFAULT_NOTEBOOK_ID,
): Promise<FreePracticePage[]> {
  return serializePageCreation(async () => {
    const pages = await listPageRows(notebookId, false);
    if (pages.length > 0) return pages;
    return [await insertPageRow(notebookId)];
  });
}

export function addPage(notebookId: string = DEFAULT_NOTEBOOK_ID): Promise<FreePracticePage> {
  return serializePageCreation(() => insertPageRow(notebookId));
}

export function savePageContent(id: string, content: string): Promise<void> {
  return updatePageContentRow(id, content);
}

/** 删除先进「最近删除」（§16.1），30 天内可恢复 */
export function deletePage(id: string): Promise<void> {
  return setPageDeletedAt(id, new Date().toISOString());
}

export function restorePage(id: string): Promise<void> {
  return setPageDeletedAt(id, null);
}

export function deletePageForever(id: string): Promise<void> {
  return deletePageRow(id);
}

export function listDeletedPages(
  notebookId: string = DEFAULT_NOTEBOOK_ID,
): Promise<FreePracticePage[]> {
  return listPageRows(notebookId, true);
}

export function purgeExpiredPages(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RECYCLE_BIN_RETENTION_DAYS * DAY_MS).toISOString();
  return purgePagesDeletedBefore(cutoff);
}

export const DEFAULT_FREE_PRACTICE_PREFS: FreePracticePrefs = {
  font: DEFAULT_PAPER_FONT,
  size: DEFAULT_PAPER_SIZE,
  lastPageId: null,
};

export function parseFreePracticePrefs(raw: string | null): FreePracticePrefs {
  if (!raw) return { ...DEFAULT_FREE_PRACTICE_PREFS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const font = PAPER_FONTS.some((f) => f.id === parsed.font)
      ? (parsed.font as PaperFont)
      : DEFAULT_PAPER_FONT;
    const size = PAPER_SIZES.some((s) => s.id === parsed.size)
      ? (parsed.size as PaperSize)
      : DEFAULT_PAPER_SIZE;
    const lastPageId = typeof parsed.lastPageId === "string" ? parsed.lastPageId : null;
    return { font, size, lastPageId };
  } catch {
    return { ...DEFAULT_FREE_PRACTICE_PREFS };
  }
}

export async function loadFreePracticePrefs(): Promise<FreePracticePrefs> {
  return parseFreePracticePrefs(await readEnglishSetting(FREE_PRACTICE_PREFS_KEY));
}

export function saveFreePracticePrefs(prefs: FreePracticePrefs): Promise<void> {
  return writeEnglishSetting(FREE_PRACTICE_PREFS_KEY, JSON.stringify(prefs));
}
