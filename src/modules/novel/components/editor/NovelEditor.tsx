import { openSearchPanel } from "@codemirror/search";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef, type CSSProperties } from "react";
import {
  AUTO_SNAPSHOT_INTERVAL_MS,
  EDITOR_FIRST_LINE_INDENT,
  EDITOR_FONTS,
  EDITOR_LINE_HEIGHT,
  EDITOR_MAX_WIDTH_PX,
  EDITOR_THEMES,
} from "../../constants";
import {
  discardUnsaved,
  flushUnsaved,
  freezeUnsaved,
  markSaved,
  recordUnsaved,
} from "../../../../shared/recovery/recoveryJournal";
import { flushLastWriting, rememberLastWriting } from "../../../../shared/resume/lastWriting";
import { createAutosaveScheduler } from "../../logic/autosaveScheduler";
import { chapterRecoveryTarget } from "../../logic/crashRecovery";
import { loadChapterContent, saveChapterContent } from "../../logic/chapterService";
import { autoSnapshotIfChanged } from "../../logic/revisionService";
import { countNovelChars } from "../../logic/wordCount";
import { useAiAssistantStore } from "../../store/aiAssistantStore";
import { useWorkbenchStore, type EditorHandle } from "../../store/workbenchStore";
import {
  aiInsertTransaction,
  createEditorExtensions,
  externalSync,
  flashRangeEffect,
} from "./editorSetup";

const LIVE_COUNT_DELAY_MS = 150;
const CURSOR_TRACK_DELAY_MS = 150;
const FLASH_MS = 1500;

interface NovelEditorProps {
  novelId: string;
}

/**
 * 正文编辑器。每个章节保留一份 EditorState（含撤销历史），切换章节后回来仍可撤销（§5.4）。
 * 未保存内容按章节记版本号：保存期间又输入的内容不会被误标为已保存，保存失败会自动重试。
 */
export function NovelEditor({ novelId }: NovelEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const prefs = useWorkbenchStore((s) => s.prefs);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const store = useWorkbenchStore.getState;

    const stateCache = new Map<string, EditorState>();
    /** chapterId → 未保存修改的版本号 */
    const dirty = new Map<string, number>();
    const touchedSinceSnapshot = new Set<string>();
    let boundChapterId: string | null = null;
    let switchToken = 0;
    let countTimer: ReturnType<typeof setTimeout> | null = null;
    let cursorTimer: ReturnType<typeof setTimeout> | null = null;
    let flashTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const contentOf = (chapterId: string): string | null => {
      if (chapterId === boundChapterId) return view.state.doc.toString();
      return stateCache.get(chapterId)?.doc.toString() ?? null;
    };

    const saveDirty = async () => {
      if (dirty.size === 0) return;
      store().setSaveStatus("saving");
      let failure: unknown = null;
      for (const [chapterId, version] of [...dirty]) {
        const content = contentOf(chapterId);
        if (content === null) {
          dirty.delete(chapterId);
          continue;
        }
        try {
          const result = await saveChapterContent(novelId, chapterId, content);
          if (dirty.get(chapterId) === version) dirty.delete(chapterId);
          void markSaved(chapterRecoveryTarget(chapterId).key, content);
          store().markChapterSaved(chapterId, result.wordCount, result.updatedAt);
        } catch (error) {
          failure = error;
        }
      }
      if (disposed) return;
      if (failure) {
        store().setSaveStatus(
          "error",
          failure instanceof Error ? failure.message : String(failure),
        );
        scheduler.schedule();
      } else {
        store().setSaveStatus(dirty.size > 0 ? "pending" : "saved");
      }
    };

    const scheduler = createAutosaveScheduler({
      save: saveDirty,
      isComposing: () => view.composing,
    });

    const updateLiveCount = () => {
      if (countTimer) clearTimeout(countTimer);
      countTimer = setTimeout(() => {
        // 拼音组合过程中不统计（§16.4），组合结束后会再次触发
        if (!view.composing) store().setLiveWordCount(countNovelChars(view.state.doc.toString()));
      }, LIVE_COUNT_DELAY_MS);
    };

    // §5.5.2a：记录光标和选区；拼音组合中不更新，失焦后保留最后的位置
    const recordCursor = () => {
      if (!boundChapterId || view.composing) return;
      const { anchor, head } = view.state.selection.main;
      store().setCursor({ chapterId: boundChapterId, anchor, head });
    };
    const trackCursor = () => {
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(recordCursor, CURSOR_TRACK_DELAY_MS);
    };

    // §4「继续上次写作」：记下最后打开的章节、光标和滚动位置
    const rememberPosition = () => {
      if (!boundChapterId || disposed) return;
      const height = Math.max(0, view.scrollDOM.getBoundingClientRect().top - view.documentTop);
      const topBlock = view.lineBlockAtHeight(height);
      rememberLastWriting({
        module: "novel",
        targetId: boundChapterId,
        parentId: novelId,
        cursor: view.state.selection.main.head,
        scrollTop: view.scrollDOM.scrollTop,
        topPos: topBlock.from,
        topOffset: Math.max(0, Math.round(height - topBlock.top)),
      });
    };

    const extensions = createEditorExtensions({
      onSave: () => {
        void scheduler.flush();
      },
      completion: {
        getNames: () => {
          const { characters, settingEntries } = store();
          return [...characters.map((c) => c.name), ...settingEntries.map((e) => e.name)];
        },
        isEnabled: () => store().prefs.nameCompletion,
      },
      onAskAi: () => {
        if (cursorTimer) clearTimeout(cursorTimer);
        recordCursor();
        useAiAssistantStore.getState().askAboutSelection();
      },
      onUpdate: EditorView.updateListener.of((update) => {
        if ((update.selectionSet || update.docChanged) && boundChapterId) {
          trackCursor();
          rememberPosition();
        }
        if (!update.docChanged || !boundChapterId) return;
        updateLiveCount();
        if (update.transactions.some((tr) => tr.annotation(externalSync))) return;
        const editedId = boundChapterId;
        recordUnsaved(chapterRecoveryTarget(editedId), () => contentOf(editedId) ?? "");
        dirty.set(boundChapterId, (dirty.get(boundChapterId) ?? 0) + 1);
        touchedSinceSnapshot.add(boundChapterId);
        store().setSaveStatus("pending");
        scheduler.schedule();
      }),
    });

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "",
        extensions: [...extensions, EditorState.readOnly.of(true)],
      }),
    });

    const onCompositionEnd = () => {
      updateLiveCount();
      trackCursor();
    };
    // 失焦前立即记下位置（不等防抖），点 AI 小窗口后用的就是这里
    const onBlur = () => {
      if (cursorTimer) clearTimeout(cursorTimer);
      recordCursor();
    };
    view.contentDOM.addEventListener("blur", onBlur);
    view.contentDOM.addEventListener("compositionend", onCompositionEnd);
    view.scrollDOM.addEventListener("scroll", rememberPosition, { passive: true });

    const handle: EditorHandle = {
      async showChapter(chapterId) {
        if (chapterId === boundChapterId) return;
        const token = ++switchToken;
        await scheduler.flush();
        if (token !== switchToken || disposed) return;
        if (boundChapterId && boundChapterId !== chapterId) {
          stateCache.set(boundChapterId, view.state);
        }
        let state = stateCache.get(chapterId);
        if (!state) {
          const content = await loadChapterContent(chapterId);
          if (token !== switchToken || disposed) return;
          state = EditorState.create({ doc: content, extensions });
          stateCache.set(chapterId, state);
        }
        boundChapterId = chapterId;
        view.setState(state);
        store().setLiveWordCount(countNovelChars(state.doc.toString()));
        const restore = store().pendingRestore;
        if (restore?.chapterId === chapterId) {
          useWorkbenchStore.setState({ pendingRestore: null });
          const length = view.state.doc.length;
          const pos = Math.min(Math.max(restore.cursor, 0), length);
          if (restore.topPos !== undefined) {
            view.dispatch({
              selection: EditorSelection.cursor(pos),
              effects: EditorView.scrollIntoView(Math.min(Math.max(restore.topPos, 0), length), {
                y: "start",
                yMargin: -(restore.topOffset ?? 0),
              }),
            });
          } else {
            view.dispatch({ selection: EditorSelection.cursor(pos) });
            // 旧记录只有像素位置：等布局完成再滚动；内容比上次短时滚到能滚的最远处
            requestAnimationFrame(() => {
              if (disposed || boundChapterId !== chapterId) return;
              view.scrollDOM.scrollTop = restore.scrollTop;
              rememberPosition();
            });
          }
        } else {
          rememberPosition();
        }
        recordCursor();
        view.focus();
      },
      flush: () => scheduler.flush(),
      hasUnsavedChanges: () => dirty.size > 0 || scheduler.hasPending(),
      getContent: () => view.state.doc.toString(),
      getChapterContent: contentOf,
      applyExternalContent(chapterId, content) {
        void markSaved(chapterRecoveryTarget(chapterId).key, content);
        if (chapterId === boundChapterId) {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: content },
            annotations: externalSync.of(true),
          });
          return;
        }
        const cached = stateCache.get(chapterId);
        if (cached) {
          stateCache.set(
            chapterId,
            cached.update({ changes: { from: 0, to: cached.doc.length, insert: content } }).state,
          );
        }
      },
      forgetChapter(chapterId) {
        void discardUnsaved(chapterRecoveryTarget(chapterId).key);
        stateCache.delete(chapterId);
        dirty.delete(chapterId);
        touchedSinceSnapshot.delete(chapterId);
        if (chapterId === boundChapterId) {
          boundChapterId = null;
          view.setState(
            EditorState.create({
              doc: "",
              extensions: [...extensions, EditorState.readOnly.of(true)],
            }),
          );
        }
      },
      select(from, to) {
        const length = view.state.doc.length;
        view.dispatch({
          selection: EditorSelection.single(Math.min(from, length), Math.min(to, length)),
          effects: EditorView.scrollIntoView(Math.min(from, length), { y: "center" }),
        });
        view.focus();
      },
      openSearch() {
        openSearchPanel(view);
      },
      insertText(chapterId, text) {
        if (chapterId !== boundChapterId || view.state.readOnly) return false;
        const saved = store().cursor;
        view.dispatch(
          aiInsertTransaction(view.state, text, saved?.chapterId === chapterId ? saved : null),
        );
        view.focus();
        return true;
      },
      flashRange(chapterId, from, to) {
        if (chapterId !== boundChapterId) return;
        const length = view.state.doc.length;
        const range = { from: Math.min(from, length), to: Math.min(to, length) };
        if (flashTimer) clearTimeout(flashTimer);
        view.dispatch({ effects: flashRangeEffect.of(range) });
        flashTimer = setTimeout(() => {
          if (!disposed) view.dispatch({ effects: flashRangeEffect.of(null) });
        }, FLASH_MS);
      },
      prepareRecovery() {
        return flushUnsaved([...dirty.keys()].map((id) => chapterRecoveryTarget(id).key));
      },
      async discardUnsaved() {
        scheduler.cancel();
        const ids = [...dirty.keys()];
        dirty.clear();
        for (const id of ids) await discardUnsaved(chapterRecoveryTarget(id).key);
        store().setSaveStatus("saved");
      },
    };

    // §16.2.2：每 5 分钟为改动过的章节各存一个自动快照（内容未变则跳过）
    const snapshotTimer = setInterval(() => {
      void (async () => {
        await scheduler.flush();
        for (const chapterId of [...touchedSinceSnapshot]) {
          const content = contentOf(chapterId);
          touchedSinceSnapshot.delete(chapterId);
          if (content !== null)
            await autoSnapshotIfChanged(chapterId, content).catch(() => undefined);
        }
      })();
    }, AUTO_SNAPSHOT_INTERVAL_MS);

    const onBeforeUnload = () => {
      void scheduler.flush();
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    store().registerEditor(handle);

    return () => {
      store().registerEditor(null);
      window.removeEventListener("beforeunload", onBeforeUnload);
      view.contentDOM.removeEventListener("compositionend", onCompositionEnd);
      view.contentDOM.removeEventListener("blur", onBlur);
      view.scrollDOM.removeEventListener("scroll", rememberPosition);
      void flushLastWriting();
      clearInterval(snapshotTimer);
      if (countTimer) clearTimeout(countTimer);
      if (cursorTimer) clearTimeout(cursorTimer);
      if (flashTimer) clearTimeout(flashTimer);
      view.dom.remove();
      // 离开页面：先写完未保存内容再销毁（数据库调用不依赖组件存活）
      void scheduler.flush().finally(() => {
        for (const id of dirty.keys()) freezeUnsaved(chapterRecoveryTarget(id).key);
        disposed = true;
        scheduler.dispose();
        view.destroy();
      });
    };
  }, [novelId]);

  const theme = EDITOR_THEMES[prefs.theme];
  const style = {
    "--editor-bg": theme.background,
    "--editor-fg": theme.foreground,
    "--editor-font": EDITOR_FONTS[prefs.font].family,
    "--editor-font-size": `${prefs.fontSize}px`,
    "--editor-line-height": String(EDITOR_LINE_HEIGHT),
    "--editor-max-width": `${EDITOR_MAX_WIDTH_PX}px`,
    "--editor-indent": prefs.firstLineIndent ? EDITOR_FIRST_LINE_INDENT : "0",
  } as CSSProperties;

  return (
    <div
      className={`novel-editor ${prefs.theme === "night" ? "novel-editor-dark" : ""}`}
      style={style}
      ref={hostRef}
    />
  );
}
