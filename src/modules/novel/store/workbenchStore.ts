import { create } from "zustand";
import * as chapterService from "../logic/chapterService";
import {
  loadEditorPrefs,
  saveEditorPrefs,
  type EditorPrefs,
  DEFAULT_EDITOR_PREFS,
} from "../logic/editorPrefs";
import { flushAllFieldSavers } from "../logic/fieldSaver";
import * as infoService from "../logic/infoService";
import * as novelService from "../logic/novelService";
import { moveItem } from "../logic/ordering";
import type { EditorCursor } from "../logic/position";
import { shouldClearReferencedChapter } from "../logic/referenceClose";
import { shouldCollapseSidePanels } from "../logic/referenceLayout";
import type { ChapterMeta, Novel, NovelCharacter, NovelSettingEntry } from "../types";

export type SaveStatus = "saved" | "pending" | "saving" | "error";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 编辑器对外暴露的命令（由 NovelEditor 注册） */
export interface EditorHandle {
  /** 切换显示的章节；会先保存当前章节 */
  showChapter: (chapterId: string) => Promise<void>;
  /** 立即写入所有未保存内容（失败不抛出，会自动重试；用 hasUnsavedChanges 判断结果） */
  flush: () => Promise<void>;
  hasUnsavedChanges: () => boolean;
  getContent: () => string;
  /** 章节在编辑器里的最新正文（含未保存修改）；编辑器没打开过该章节时返回 null */
  getChapterContent: (chapterId: string) => string | null;
  /** 外部修改了章节正文（全书替换、恢复版本）：同步到编辑器，当前章节可 Ctrl+Z 撤回 */
  applyExternalContent: (chapterId: string, content: string) => void;
  forgetChapter: (chapterId: string) => void;
  select: (from: number, to: number) => void;
  openSearch: () => void;
  /**
   * 在作者最后的光标处插入文字（有选区时插在选区末尾），作为一次普通输入：可 Ctrl+Z 撤销，会自动保存。
   * 章节不是当前显示的章节时返回 false。
   */
  insertText: (chapterId: string, text: string) => boolean;
  /** 短暂标出一段正文（1.5 秒） */
  flashRange: (chapterId: string, from: number, to: number) => void;
  /** 关窗时保存失败：把未保存的章节写进恢复记录；全部写好返回 true（§16.2.7） */
  prepareRecovery: () => Promise<boolean>;
  /** 放弃所有未保存的章节修改（连同恢复记录） */
  discardUnsaved: () => Promise<void>;
}

export type SidePanel = "none" | "info" | "search" | "history" | "recycle";

/** 首页「继续上次写作」进来时要恢复的光标和滚动位置（§4） */
export interface PendingRestore {
  chapterId: string;
  cursor: number;
  scrollTop: number;
  topPos?: number;
  topOffset?: number;
}

export interface OpenOptions {
  chapterId?: string;
  restore?: PendingRestore | null;
}

interface WorkbenchState {
  novelId: string | null;
  novel: Novel | null;
  notFound: boolean;
  chapters: ChapterMeta[];
  activeChapterId: string | null;
  liveWordCount: number | null;
  characters: NovelCharacter[];
  settingEntries: NovelSettingEntry[];
  saveStatus: SaveStatus;
  saveError: string | null;
  prefs: EditorPrefs;
  focusMode: boolean;
  panel: SidePanel;
  /** 只读参考面板（§17） */
  referenceOpen: boolean;
  /** 参考面板正在对照的章节；对照人物卡时为 null */
  referenceChapterId: string | null;
  /** 打开参考时自动收起的目录；关闭参考时恢复 */
  referenceHidToc: boolean;
  /** 打开参考时自动收起的右侧面板；关闭参考且用户没有另开面板时恢复 */
  referenceSavedPanel: SidePanel | null;
  editor: EditorHandle | null;
  /** §5.5.2a：编辑器最后记录的光标和选区（失焦后保留） */
  cursor: EditorCursor | null;
  pendingRestore: PendingRestore | null;

  open: (novelId: string, options?: OpenOptions) => Promise<void>;
  close: () => Promise<void>;
  /** 写入正文和小说信息/人物/设定里所有未保存内容；任何一项失败则抛出（列出失败项） */
  flushAll: () => Promise<void>;
  registerEditor: (handle: EditorHandle | null) => void;
  selectChapter: (chapterId: string) => Promise<void>;
  createChapter: () => Promise<void>;
  renameChapter: (chapterId: string, title: string) => Promise<void>;
  deleteChapter: (chapterId: string) => Promise<void>;
  moveChapter: (movingId: string, targetId: string) => Promise<void>;
  reloadChapters: () => Promise<void>;
  markChapterSaved: (chapterId: string, wordCount: number, updatedAt: string) => void;
  setLiveWordCount: (count: number | null) => void;
  setCursor: (cursor: EditorCursor | null) => void;
  setSaveStatus: (status: SaveStatus, error?: string | null) => void;
  updatePrefs: (patch: Partial<EditorPrefs>) => void;
  setPanel: (panel: SidePanel) => void;
  setReferenceOpen: (open: boolean, width?: number) => void;
  setReferenceChapterId: (chapterId: string | null) => void;
  syncReferenceLayout: (width: number) => void;
  toggleFocusMode: () => void;
  refreshNovel: () => Promise<void>;
  reloadInfo: () => Promise<void>;
  setCharacters: (list: NovelCharacter[]) => void;
  setSettingEntries: (list: NovelSettingEntry[]) => void;
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  novelId: null,
  novel: null,
  notFound: false,
  chapters: [],
  activeChapterId: null,
  liveWordCount: null,
  characters: [],
  settingEntries: [],
  saveStatus: "saved",
  saveError: null,
  prefs: DEFAULT_EDITOR_PREFS,
  focusMode: false,
  panel: "none",
  referenceOpen: false,
  referenceChapterId: null,
  referenceHidToc: false,
  referenceSavedPanel: null,
  editor: null,
  cursor: null,
  pendingRestore: null,

  async open(novelId, options = {}) {
    set({
      novelId,
      novel: null,
      notFound: false,
      chapters: [],
      activeChapterId: null,
      liveWordCount: null,
      saveStatus: "saved",
      saveError: null,
      panel: "none",
      referenceOpen: false,
      referenceChapterId: null,
      referenceHidToc: false,
      referenceSavedPanel: null,
      focusMode: false,
      cursor: null,
      pendingRestore: options.restore ?? null,
    });
    const [novel, chapters, characters, settingEntries, prefs] = await Promise.all([
      novelService.getNovel(novelId),
      chapterService.listChapters(novelId),
      infoService.listCharacters(novelId),
      infoService.listSettingEntries(novelId),
      loadEditorPrefs(),
    ]);
    if (get().novelId !== novelId) return;
    if (!novel) {
      set({ notFound: true });
      return;
    }
    set({ novel, chapters, characters, settingEntries, prefs });
    const target = chapters.find((c) => c.id === options.chapterId) ?? chapters[0];
    if (target) await get().selectChapter(target.id);
  },

  async close() {
    await get().editor?.flush();
    set({ novelId: null, novel: null, chapters: [], activeChapterId: null });
  },

  async flushAll() {
    const failures: string[] = [];
    const [editorResult, fieldsResult] = await Promise.allSettled([
      (async () => {
        const { editor } = get();
        if (!editor) return;
        await editor.flush();
        if (editor.hasUnsavedChanges()) throw new Error(get().saveError ?? "写入失败");
      })(),
      flushAllFieldSavers(),
    ]);
    if (editorResult.status === "rejected") {
      failures.push(`正文：${errorText(editorResult.reason)}`);
    }
    if (fieldsResult.status === "rejected") failures.push(errorText(fieldsResult.reason));
    if (failures.length > 0) throw new Error(failures.join("；"));
  },

  registerEditor(handle) {
    set({ editor: handle });
    const active = get().activeChapterId;
    if (handle && active) void handle.showChapter(active);
  },

  async selectChapter(chapterId) {
    const { editor } = get();
    if (editor) await editor.showChapter(chapterId);
    set({ activeChapterId: chapterId });
    closeReferenceIfNeeded(get, { openedChapterId: chapterId });
  },

  async createChapter() {
    const { novelId, editor } = get();
    if (!novelId) return;
    await editor?.flush();
    const chapter = await chapterService.createChapter(novelId);
    set({ chapters: [...get().chapters, chapter] });
    await get().selectChapter(chapter.id);
  },

  async renameChapter(chapterId, title) {
    const normalized = await chapterService.renameChapter(chapterId, title);
    set({
      chapters: get().chapters.map((c) => (c.id === chapterId ? { ...c, title: normalized } : c)),
    });
  },

  async deleteChapter(chapterId) {
    const { editor, chapters, activeChapterId } = get();
    await editor?.flush();
    await chapterService.deleteChapter(chapterId);
    editor?.forgetChapter(chapterId);
    const index = chapters.findIndex((c) => c.id === chapterId);
    const remaining = chapters.filter((c) => c.id !== chapterId);
    set({ chapters: remaining });
    if (activeChapterId === chapterId) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      if (next) await get().selectChapter(next.id);
      else set({ activeChapterId: null, liveWordCount: null });
    }
    closeReferenceIfNeeded(get, {
      deletedChapterId: chapterId,
      liveChapterIds: remaining.map((chapter) => chapter.id),
    });
  },

  async moveChapter(movingId, targetId) {
    const ids = moveItem(
      get().chapters.map((c) => c.id),
      movingId,
      targetId,
    );
    const byId = new Map(get().chapters.map((c) => [c.id, c]));
    set({
      chapters: ids
        .map((id, index) => {
          const chapter = byId.get(id);
          return chapter ? { ...chapter, sortOrder: index } : null;
        })
        .filter((c): c is ChapterMeta => c !== null),
    });
    await chapterService.reorderChapters(ids);
  },

  async reloadChapters() {
    const { novelId, activeChapterId } = get();
    if (!novelId) return;
    const chapters = await chapterService.listChapters(novelId);
    set({ chapters });
    closeReferenceIfNeeded(get, { liveChapterIds: chapters.map((chapter) => chapter.id) });
    if (!activeChapterId && chapters[0]) await get().selectChapter(chapters[0].id);
  },

  markChapterSaved(chapterId, wordCount, updatedAt) {
    set({
      chapters: get().chapters.map((c) =>
        c.id === chapterId ? { ...c, wordCount, updatedAt } : c,
      ),
    });
  },

  setLiveWordCount(count) {
    set({ liveWordCount: count });
  },

  setCursor(cursor) {
    const current = get().cursor;
    if (
      current &&
      cursor &&
      current.chapterId === cursor.chapterId &&
      current.anchor === cursor.anchor &&
      current.head === cursor.head
    ) {
      return;
    }
    set({ cursor });
  },

  setSaveStatus(status, error = null) {
    set({ saveStatus: status, saveError: error });
  },

  updatePrefs(patch) {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    void saveEditorPrefs(prefs);
  },

  setPanel(panel) {
    set({ panel: get().panel === panel ? "none" : panel });
  },

  setReferenceOpen(open, width = typeof window === "undefined" ? 1920 : window.innerWidth) {
    if (!open) {
      const { referenceSavedPanel, panel } = get();
      set({
        referenceOpen: false,
        referenceChapterId: null,
        referenceHidToc: false,
        referenceSavedPanel: null,
        panel: panel === "none" && referenceSavedPanel ? referenceSavedPanel : panel,
      });
      return;
    }
    const collapse = shouldCollapseSidePanels(width);
    const { panel, focusMode } = get();
    set({
      referenceOpen: true,
      referenceHidToc: collapse && !focusMode,
      referenceSavedPanel: collapse && panel !== "none" ? panel : null,
      panel: collapse ? "none" : panel,
    });
  },

  setReferenceChapterId(chapterId) {
    set({ referenceChapterId: chapterId });
  },

  syncReferenceLayout(width) {
    const { referenceOpen, focusMode, panel, referenceSavedPanel } = get();
    if (!referenceOpen) return;
    if (shouldCollapseSidePanels(width)) {
      set({
        referenceHidToc: !focusMode,
        referenceSavedPanel: panel !== "none" ? panel : referenceSavedPanel,
        panel: "none",
      });
      return;
    }
    set({
      referenceHidToc: false,
      panel: panel === "none" && referenceSavedPanel ? referenceSavedPanel : panel,
      referenceSavedPanel: null,
    });
  },

  toggleFocusMode() {
    set({ focusMode: !get().focusMode });
  },

  async refreshNovel() {
    const { novelId } = get();
    if (!novelId) return;
    const novel = await novelService.getNovel(novelId);
    if (novel) set({ novel });
  },

  async reloadInfo() {
    const { novelId } = get();
    if (!novelId) return;
    const [characters, settingEntries] = await Promise.all([
      infoService.listCharacters(novelId),
      infoService.listSettingEntries(novelId),
    ]);
    set({ characters, settingEntries });
  },

  setCharacters(list) {
    set({ characters: list });
  },

  setSettingEntries(list) {
    set({ settingEntries: list });
  },
}));

function closeReferenceIfNeeded(
  get: () => WorkbenchState,
  options: {
    deletedChapterId?: string;
    openedChapterId?: string;
    liveChapterIds?: readonly string[];
  },
) {
  const state = get();
  if (!state.referenceOpen) return;
  if (!shouldClearReferencedChapter(state.referenceChapterId, options)) return;
  state.setReferenceOpen(false);
}

/** 全书字数：当前章节用实时字数，其余用已保存字数 */
export function selectTotalWords(state: WorkbenchState): number {
  return state.chapters.reduce((sum, chapter) => {
    if (chapter.id === state.activeChapterId && state.liveWordCount !== null) {
      return sum + state.liveWordCount;
    }
    return sum + chapter.wordCount;
  }, 0);
}
