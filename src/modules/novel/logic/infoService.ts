import * as characterRepo from "../data/characterRepository";
import { getNovel, touchNovel } from "../data/novelRepository";
import { insertRecycleEntry } from "../data/recycleBinRepository";
import * as settingRepo from "../data/settingEntryRepository";
import type {
  CharacterFields,
  NovelCharacter,
  NovelSettingEntry,
  SettingEntryFields,
} from "../types";
import { shiftItem } from "./ordering";

/** 人物、设定条目：删除时把整行存进回收站，可原样恢复 */

export interface CharacterRecyclePayload {
  novelTitle: string;
  character: NovelCharacter;
}

export interface SettingEntryRecyclePayload {
  novelTitle: string;
  entry: NovelSettingEntry;
}

export function listCharacters(novelId: string): Promise<NovelCharacter[]> {
  return characterRepo.listCharacters(novelId);
}

export async function addCharacter(novelId: string): Promise<NovelCharacter> {
  const order = await characterRepo.nextCharacterSortOrder(novelId);
  const character = await characterRepo.insertCharacter(
    novelId,
    { ...characterRepo.EMPTY_CHARACTER_FIELDS, name: "新人物" },
    order,
  );
  await touchNovel(novelId);
  return character;
}

export async function updateCharacter(
  character: NovelCharacter,
  field: keyof CharacterFields,
  value: string,
): Promise<void> {
  await characterRepo.updateCharacterField(character.id, field, value);
  await touchNovel(character.novelId);
}

export async function moveCharacter(
  list: NovelCharacter[],
  id: string,
  offset: -1 | 1,
): Promise<string[]> {
  const ids = shiftItem(
    list.map((c) => c.id),
    id,
    offset,
  );
  await characterRepo.updateCharacterOrder(ids);
  return ids;
}

export async function deleteCharacter(characterId: string): Promise<void> {
  const character = await characterRepo.getCharacter(characterId);
  if (!character) return;
  const novel = await getNovel(character.novelId, true);
  const payload: CharacterRecyclePayload = { novelTitle: novel?.title ?? "", character };
  await insertRecycleEntry("character", characterId, payload);
  await characterRepo.deleteCharacterRow(characterId);
  await touchNovel(character.novelId);
}

export function listSettingEntries(novelId: string): Promise<NovelSettingEntry[]> {
  return settingRepo.listSettingEntries(novelId);
}

export async function addSettingEntry(novelId: string): Promise<NovelSettingEntry> {
  const order = await settingRepo.nextSettingEntrySortOrder(novelId);
  const entry = await settingRepo.insertSettingEntry(
    novelId,
    { name: "新设定", content: "" },
    order,
  );
  await touchNovel(novelId);
  return entry;
}

export async function updateSettingEntry(
  entry: NovelSettingEntry,
  field: keyof SettingEntryFields,
  value: string,
): Promise<void> {
  await settingRepo.updateSettingEntryField(entry.id, field, value);
  await touchNovel(entry.novelId);
}

export async function moveSettingEntry(
  list: NovelSettingEntry[],
  id: string,
  offset: -1 | 1,
): Promise<string[]> {
  const ids = shiftItem(
    list.map((e) => e.id),
    id,
    offset,
  );
  await settingRepo.updateSettingEntryOrder(ids);
  return ids;
}

export async function deleteSettingEntry(entryId: string): Promise<void> {
  const entry = await settingRepo.getSettingEntry(entryId);
  if (!entry) return;
  const novel = await getNovel(entry.novelId, true);
  const payload: SettingEntryRecyclePayload = { novelTitle: novel?.title ?? "", entry };
  await insertRecycleEntry("setting_entry", entryId, payload);
  await settingRepo.deleteSettingEntryRow(entryId);
  await touchNovel(entry.novelId);
}
