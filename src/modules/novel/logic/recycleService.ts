import { RECYCLE_BIN_RETENTION_DAYS } from "../../../shared/constants";
import * as noteRepo from "../data/authorNoteRepository";
import * as chapters from "../data/chapterRepository";
import * as characterRepo from "../data/characterRepository";
import { getNovel, isNovelDeleted, setNovelDeletedAt } from "../data/novelRepository";
import * as recycle from "../data/recycleBinRepository";
import * as settingRepo from "../data/settingEntryRepository";
import type { RecycleBinEntry } from "../types";
import type { ChapterRecyclePayload } from "./chapterService";
import type { CharacterRecyclePayload, SettingEntryRecyclePayload } from "./infoService";
import { purgeNovel, type NovelRecyclePayload } from "./novelService";

export const RECYCLE_TYPE_LABELS: Record<recycle.NovelRecycleItemType, string> = {
  novel: "小说",
  chapter: "章节",
  character: "人物",
  setting_entry: "设定",
  author_note: "交代事项",
};

/** 交代事项是全局的，删除时记下内容开头和所属小说名，供回收站列表显示 */
export interface AuthorNoteRecyclePayload {
  title: string;
  novelId: string | null;
  novelTitle: string | null;
}

function parsePayload<T>(row: recycle.RecycleRow): Partial<T> {
  try {
    return JSON.parse(row.payload) as Partial<T>;
  } catch {
    return {};
  }
}

function toEntry(row: recycle.RecycleRow): RecycleBinEntry {
  const base = { id: row.id, itemId: row.item_id, deletedAt: row.deleted_at };
  switch (row.item_type) {
    case "novel": {
      const payload = parsePayload<NovelRecyclePayload>(row);
      return {
        ...base,
        itemType: "novel",
        title: payload.title ?? "",
        novelId: row.item_id,
        novelTitle: null,
      };
    }
    case "chapter": {
      const payload = parsePayload<ChapterRecyclePayload>(row);
      return {
        ...base,
        itemType: "chapter",
        title: payload.title ?? "",
        novelId: payload.novelId ?? null,
        novelTitle: payload.novelTitle ?? null,
      };
    }
    case "character": {
      const payload = parsePayload<CharacterRecyclePayload>(row);
      return {
        ...base,
        itemType: "character",
        title: payload.character?.name ?? "",
        novelId: payload.character?.novelId ?? null,
        novelTitle: payload.novelTitle ?? null,
      };
    }
    case "setting_entry": {
      const payload = parsePayload<SettingEntryRecyclePayload>(row);
      return {
        ...base,
        itemType: "setting_entry",
        title: payload.entry?.name ?? "",
        novelId: payload.entry?.novelId ?? null,
        novelTitle: payload.novelTitle ?? null,
      };
    }
    case "author_note": {
      const payload = parsePayload<AuthorNoteRecyclePayload>(row);
      return {
        ...base,
        itemType: "author_note",
        title: payload.title ?? "",
        novelId: payload.novelId ?? null,
        novelTitle: payload.novelTitle ?? null,
      };
    }
  }
}

/** 所属小说名按现在的书名显示（删除后改过名、或合并导入另存为副本时，payload 里记的是旧名） */
export async function listRecycleEntries(): Promise<RecycleBinEntry[]> {
  const entries = (await recycle.listRecycleRows()).map(toEntry);
  const titles = new Map<string, string>();
  for (const novelId of new Set(entries.map((e) => (e.itemType === "novel" ? null : e.novelId)))) {
    if (!novelId) continue;
    const novel = await getNovel(novelId, true);
    if (novel) titles.set(novelId, novel.title);
  }
  return entries.map((entry) =>
    entry.novelId && titles.has(entry.novelId)
      ? { ...entry, novelTitle: titles.get(entry.novelId)! }
      : entry,
  );
}

export class RecycleRestoreError extends Error {}

async function assertParentNovelActive(
  novelId: string | undefined,
  novelTitle?: string,
): Promise<void> {
  if (!novelId || !(await getNovel(novelId, true))) {
    throw new RecycleRestoreError("所属小说已被彻底删除，无法恢复。");
  }
  if (await isNovelDeleted(novelId)) {
    throw new RecycleRestoreError(`请先在回收站恢复所属小说《${novelTitle ?? ""}》。`);
  }
}

export async function restoreRecycleEntry(entryId: string): Promise<RecycleBinEntry> {
  const row = await recycle.getRecycleRow(entryId);
  if (!row) throw new RecycleRestoreError("回收站中找不到这一项，可能已被恢复或删除。");
  const entry = toEntry(row);
  switch (row.item_type) {
    case "novel":
      await setNovelDeletedAt(row.item_id, null);
      break;
    case "chapter": {
      await assertParentNovelActive(entry.novelId ?? undefined, entry.novelTitle ?? undefined);
      if (!(await chapters.getChapterMeta(row.item_id, true))) {
        throw new RecycleRestoreError("章节数据已不存在，无法恢复。");
      }
      await chapters.setChapterDeletedAt(row.item_id, null);
      break;
    }
    case "character": {
      const { character } = parsePayload<CharacterRecyclePayload>(row);
      if (!character) throw new RecycleRestoreError("人物数据损坏，无法恢复。");
      await assertParentNovelActive(character.novelId, entry.novelTitle ?? undefined);
      const { id, novelId, sortOrder, ...fields } = character;
      await characterRepo.insertCharacter(
        novelId,
        { ...characterRepo.EMPTY_CHARACTER_FIELDS, ...fields },
        sortOrder,
        id,
      );
      break;
    }
    case "setting_entry": {
      const { entry: setting } = parsePayload<SettingEntryRecyclePayload>(row);
      if (!setting) throw new RecycleRestoreError("设定数据损坏，无法恢复。");
      await assertParentNovelActive(setting.novelId, entry.novelTitle ?? undefined);
      await settingRepo.insertSettingEntry(
        setting.novelId,
        { name: setting.name, content: setting.content },
        setting.sortOrder,
        setting.id,
      );
      break;
    }
    case "author_note": {
      if (!(await noteRepo.getAuthorNote(row.item_id, true))) {
        throw new RecycleRestoreError("交代事项数据已不存在，无法恢复。");
      }
      await noteRepo.setAuthorNoteDeletedAt(row.item_id, null);
      break;
    }
  }
  await recycle.deleteRecycleRow(entryId);
  return entry;
}

/** 彻底删除（需二次确认后调用）。删小说时连同该小说其它回收站条目一起清掉 */
export async function purgeRecycleEntry(entryId: string): Promise<void> {
  const row = await recycle.getRecycleRow(entryId);
  if (!row) return;
  if (row.item_type === "novel") {
    await purgeNovel(row.item_id);
    const related = (await recycle.listRecycleRows())
      .map(toEntry)
      .filter((entry) => entry.id !== entryId && entry.novelId === row.item_id);
    for (const entry of related) await recycle.deleteRecycleRow(entry.id);
  } else if (row.item_type === "chapter") {
    await chapters.hardDeleteChapter(row.item_id);
  } else if (row.item_type === "author_note") {
    await noteRepo.hardDeleteAuthorNote(row.item_id);
  }
  await recycle.deleteRecycleRow(entryId);
}

/** §16.1：回收站保留 30 天，启动时清理过期条目 */
export async function purgeExpiredRecycleEntries(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RECYCLE_BIN_RETENTION_DAYS * 86_400_000).toISOString();
  const expired = await recycle.listExpiredRecycleRows(cutoff);
  for (const row of expired) {
    await purgeRecycleEntry(row.id);
  }
  return expired.length;
}
