import type { Novel, NovelCharacter, NovelSettingEntry } from "../types";

/** 测试用的小说资料构造函数 */

export function novel(id: string, title: string, extra: Partial<Novel> = {}): Novel {
  return {
    id,
    title,
    synopsis: "",
    coverFile: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

export function character(name: string, extra: Partial<NovelCharacter> = {}): NovelCharacter {
  return {
    id: `c-${name}`,
    novelId: "n1",
    name,
    role: "",
    appearance: "",
    personality: "",
    background: "",
    relationships: "",
    notes: "",
    sortOrder: 0,
    ...extra,
  };
}

export function setting(name: string, content: string): NovelSettingEntry {
  return { id: `s-${name}`, novelId: "n1", name, content, sortOrder: 0 };
}
