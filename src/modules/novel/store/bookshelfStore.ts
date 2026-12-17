import { create } from "zustand";
import * as novelService from "../logic/novelService";
import * as recycleService from "../logic/recycleService";
import type { NovelSummary, RecycleBinEntry } from "../types";

interface BookshelfState {
  novels: NovelSummary[];
  loading: boolean;
  error: string | null;
  recycleEntries: RecycleBinEntry[];
  load: () => Promise<void>;
  createNovel: (title: string) => Promise<string>;
  renameNovel: (id: string, title: string) => Promise<void>;
  deleteNovel: (id: string) => Promise<void>;
  loadRecycleBin: () => Promise<void>;
  restoreEntry: (entryId: string) => Promise<RecycleBinEntry>;
  purgeEntry: (entryId: string) => Promise<void>;
}

export const useBookshelfStore = create<BookshelfState>((set, get) => ({
  novels: [],
  loading: false,
  error: null,
  recycleEntries: [],

  async load() {
    set({ loading: true, error: null });
    try {
      set({ novels: await novelService.listNovels(), loading: false });
    } catch (error) {
      set({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  },

  async createNovel(title) {
    const novel = await novelService.createNovel(title);
    await get().load();
    return novel.id;
  },

  async renameNovel(id, title) {
    await novelService.renameNovel(id, title);
    await get().load();
  },

  async deleteNovel(id) {
    await novelService.deleteNovel(id);
    await Promise.all([get().load(), get().loadRecycleBin()]);
  },

  async loadRecycleBin() {
    set({ recycleEntries: await recycleService.listRecycleEntries() });
  },

  async restoreEntry(entryId) {
    const entry = await recycleService.restoreRecycleEntry(entryId);
    await Promise.all([get().load(), get().loadRecycleBin()]);
    return entry;
  },

  async purgeEntry(entryId) {
    await recycleService.purgeRecycleEntry(entryId);
    await get().loadRecycleBin();
  },
}));
