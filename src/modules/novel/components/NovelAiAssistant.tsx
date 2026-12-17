import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AiChatWindow, type AiChatWindowConfig } from "../../../shared/components/AiChatWindow";
import type { ChatMessage } from "../../../shared/components/AiChatWindow/chatSession";
import { errorMessage, showToast } from "../../../shared/components/feedback/feedbackStore";
import type { NovelAiScope } from "../constants";
import { buildNovelAiRequest } from "../logic/aiContextService";
import { NOVEL_AI_SYSTEM_PROMPT } from "../logic/aiPrompt";
import { rememberMessage, undoAuthorNote } from "../logic/memoryService";
import { buildPositionSnapshot, chapterNumberLabel } from "../logic/position";
import { insertAiReply } from "../logic/revisionService";
import { getNovelChatSession, useAiAssistantStore, type AiNotice } from "../store/aiAssistantStore";
import { useWorkbenchStore } from "../store/workbenchStore";
import { NovelMemoryDialog } from "./NovelMemoryDialog";

interface NovelAiAssistantProps {
  /** 书架页面为 null */
  currentNovelId: string | null;
  currentChapterId: string | null;
}

/** 当前打开的章节在编辑器里的最新正文和光标（不在工作台时为 null） */
function workbenchContext(currentNovelId: string | null, currentChapterId: string | null) {
  const wb = useWorkbenchStore.getState();
  if (!currentNovelId || !currentChapterId || wb.novelId !== currentNovelId) return null;
  const content = wb.editor?.getChapterContent(currentChapterId) ?? null;
  const cursor = wb.cursor?.chapterId === currentChapterId ? wb.cursor : null;
  return { wb, content, cursor };
}

/**
 * 小说区 AI 小窗口（§5.5）：每次发送都按 §5.5.3 的顺序组装资料（核心记忆、交代清单、小说信息、
 * 摘要索引、正文或降级、检索、当前位置、近期对话）。对话是全局的，切换页面或离开小说区都继续。
 */
export function NovelAiAssistant({ currentNovelId, currentChapterId }: NovelAiAssistantProps) {
  const prefs = useAiAssistantStore((s) => s.prefs);
  const load = useAiAssistantStore((s) => s.load);
  const update = useAiAssistantStore((s) => s.update);
  const inputRequest = useAiAssistantStore((s) => s.inputRequest);
  const notices = useAiAssistantStore((s) => s.notices);
  const dismissNotice = useAiAssistantStore((s) => s.dismissNotice);
  const memoryDialog = useAiAssistantStore((s) => s.memoryDialog);
  const openMemory = useAiAssistantStore((s) => s.openMemory);
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const backgroundStatus = useAiAssistantStore((s) => s.backgroundStatus);
  const compactNow = useAiAssistantStore((s) => s.compactNow);
  const session = getNovelChatSession();
  const chat = useSyncExternalStore(session.subscribe, session.getState);

  const novelTitle = useWorkbenchStore((s) =>
    s.novelId === currentNovelId ? (s.novel?.title ?? null) : null,
  );
  const chapters = useWorkbenchStore((s) => s.chapters);
  const cursor = useWorkbenchStore((s) => s.cursor);

  useEffect(() => {
    void load();
  }, [load]);

  const chapterIndex = chapters.findIndex((c) => c.id === currentChapterId);
  const chapter = chapterIndex >= 0 ? chapters[chapterIndex] : undefined;

  const focusLabel = useMemo(() => {
    if (!currentChapterId || !chapter) return null;
    const live = workbenchContext(currentNovelId, currentChapterId);
    const position = live?.cursor ?? { anchor: 0, head: 0 };
    return buildPositionSnapshot({
      novelTitle: novelTitle ?? "",
      volumeTitle: null,
      chapterIndex,
      chapterTitle: chapter.title,
      content: live?.content ?? "",
      anchor: position.anchor,
      head: position.head,
    }).focusLabel;
    // 光标在 store 里变化时重新计算；正文从编辑器现取
  }, [currentNovelId, currentChapterId, chapter, chapterIndex, novelTitle, cursor]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!prefs) return null;

  const scope: NovelAiScope = currentNovelId ? prefs.scope : "all";
  const attachPosition = prefs.attachPosition;
  const onWorkbench = Boolean(currentNovelId && currentChapterId);

  const requestFor = async (question: string, history: ChatMessage[], contextLimit: number) => {
    const live = workbenchContext(currentNovelId, currentChapterId);
    if (live) {
      try {
        await live.wb.flushAll();
      } catch (error) {
        console.warn("[novel-ai] 读取资料前保存失败，未保存的信息可能不在本次资料中", error);
      }
    }
    return buildNovelAiRequest({
      scope,
      currentNovelId,
      currentChapterId,
      liveChapterContent: live?.content ?? null,
      cursor: attachPosition && live?.cursor ? live.cursor : null,
      history: history.map((m) => ({ role: m.role, content: m.content })),
      question,
      contextLimit,
    });
  };

  const config: AiChatWindowConfig = {
    title: "小说 AI 助手",
    systemPrompt: NOVEL_AI_SYSTEM_PROMPT,
    emptyKeyHint: "尚未配置 API Key，请先在设置中填写。其他写作功能不受影响。",
    previewVersion: `${scope}|${currentNovelId ?? ""}|${currentChapterId ?? ""}|${attachPosition}|${memoryVersion}`,
    preview: async ({ history, contextLimit }) => {
      const result = await requestFor("", history, contextLimit);
      return { tokens: result.tokens, label: result.label };
    },
    buildRequest: async ({ text, history, contextLimit }) => {
      const result = await requestFor(text, history, contextLimit);
      const chapterId = currentChapterId;
      const position = result.position;
      return {
        messages: result.messages,
        label: result.label,
        meta: {
          novelId: currentNovelId,
          chapterId,
          novelTitle,
          chapterLabel: chapter ? chapterNumberLabel(chapterIndex, chapter.title) : null,
          fullTokens: String(result.fullTokens),
          omittedSummary: result.fullText ? null : result.summaryIndex,
        },
        onSent: () => {
          if (!position || !chapterId) return;
          const editor = useWorkbenchStore.getState().editor;
          const range = position.selectedText
            ? {
                from: position.cursorOffset - position.selectedText.length,
                to: position.cursorOffset,
              }
            : { from: position.nearbyFrom, to: position.nearbyTo };
          editor?.flashRange(chapterId, range.from, range.to);
        },
      };
    },
  };

  const insertAtCursor = async (content: string) => {
    const live = workbenchContext(currentNovelId, currentChapterId);
    if (!live || !currentChapterId || !live.wb.editor || live.content === null) {
      showToast("请先在工作台打开要插入的章节。", "error");
      return;
    }
    const editor = live.wb.editor;
    let inserted: boolean;
    try {
      inserted = await insertAiReply({
        chapterId: currentChapterId,
        currentContent: live.content,
        text: content,
        insert: (chapterId, text) => editor.insertText(chapterId, text),
      });
    } catch (error) {
      showToast(`保存插入前的版本失败，未插入：${errorMessage(error)}`, "error");
      return;
    }
    if (inserted) {
      showToast("已插入到光标处。Ctrl+Z 可撤销，插入前的正文已存入历史版本。", "success");
    } else {
      showToast("没有找到光标所在的章节，未插入。", "error");
    }
  };

  const remember = async (message: ChatMessage) => {
    try {
      const note = await rememberMessage({
        message,
        novelId: currentNovelId,
        chapterId: currentChapterId,
      });
      const store = useAiAssistantStore.getState();
      store.pushNotice({
        kind: "remembered",
        text: `已记住：${note.content.length > 40 ? `${note.content.slice(0, 40)}……` : note.content}`,
        noteId: note.id,
      });
      store.bumpMemory();
    } catch (error) {
      showToast(`记住失败：${errorMessage(error)}`, "error");
    }
  };

  const undoNotice = async (notice: AiNotice) => {
    if (!notice.noteId) return;
    try {
      await undoAuthorNote(notice.noteId);
      dismissNotice(notice.id);
      useAiAssistantStore.getState().bumpMemory();
      showToast("已撤销这条记录", "success");
    } catch (error) {
      showToast(`撤销失败：${errorMessage(error)}`, "error");
    }
  };

  const noticeList =
    notices.length > 0 || backgroundStatus ? (
      <div className="ai-notices">
        {notices.map((notice) => (
          <div key={notice.id} className={`ai-notice ai-notice-${notice.kind}`} role="status">
            <span>{notice.text}</span>
            {notice.kind === "remembered" && notice.noteId ? (
              <>
                <button
                  type="button"
                  className="ai-msg-action"
                  onClick={() => void undoNotice(notice)}
                >
                  撤销
                </button>
                <button
                  type="button"
                  className="ai-msg-action"
                  onClick={() => {
                    dismissNotice(notice.id);
                    openMemory("notes", notice.noteId);
                  }}
                >
                  修改
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="ai-msg-action"
              aria-label="关闭提示"
              onClick={() => dismissNotice(notice.id)}
            >
              ×
            </button>
          </div>
        ))}
        {backgroundStatus ? <div className="ai-window-hint">{backgroundStatus}</div> : null}
      </div>
    ) : null;

  return (
    <>
      <AiChatWindow
        open={prefs.open}
        onOpenChange={(open) => update({ open })}
        layout={prefs.layout}
        onLayoutChange={(layout) => update({ layout })}
        session={session}
        config={config}
        inputRequest={inputRequest}
        headerActions={
          <button
            type="button"
            className="btn btn-ghost"
            title="核心记忆、交代清单、章节摘要、对话记录"
            onClick={() => openMemory()}
          >
            记忆
          </button>
        }
        listHeader={
          chat.archivedCount > 0 ? (
            <p className="ai-window-hint">
              较早的 {chat.archivedCount} 条对话已压缩进核心记忆并归档，原文可在
              <button type="button" className="ai-link" onClick={() => openMemory("history")}>
                「记忆 › 对话记录」
              </button>
              查看。
            </p>
          ) : null
        }
        messageActions={(message) => (
          <>
            {message.role === "assistant" && onWorkbench ? (
              <button
                type="button"
                className="ai-msg-action"
                title="插入到编辑器里最后的光标处（插入前会存一个历史版本，可 Ctrl+Z 撤销）"
                onClick={() => void insertAtCursor(message.content)}
              >
                插入到光标处
              </button>
            ) : null}
            <button
              type="button"
              className="ai-msg-action"
              title="加入作者交代事项清单"
              onClick={() => void remember(message)}
            >
              记住这条
            </button>
          </>
        )}
        notices={noticeList}
        focusLine={
          onWorkbench ? (
            <>
              <label className="ai-attach-toggle">
                <input
                  type="checkbox"
                  checked={attachPosition}
                  onChange={(e) => update({ attachPosition: e.target.checked })}
                />
                附带当前位置
              </label>
              <span className="ai-focus-label">
                {attachPosition
                  ? (focusLabel ?? "AI 当前关注：本章")
                  : "不附带光标位置（AI 仍能看到全部资料）"}
              </span>
            </>
          ) : null
        }
        toolbar={
          <label className="ai-scope-select">
            AI 可见范围
            <select
              value={scope}
              disabled={!currentNovelId}
              title={currentNovelId ? undefined : "在书架页面时，AI 看到全部小说"}
              onChange={(e) => update({ scope: e.target.value as NovelAiScope })}
            >
              <option value="all">全部小说</option>
              <option value="current">仅当前小说</option>
            </select>
          </label>
        }
        footerActions={
          <button
            type="button"
            className="btn btn-ghost"
            disabled={chat.streaming || Boolean(backgroundStatus)}
            title="把较早的对话整理进核心记忆（原文归档保存，不删除）"
            onClick={() => void compactNow()}
          >
            立即压缩记忆
          </button>
        }
      />
      {memoryDialog ? (
        <NovelMemoryDialog currentNovelId={currentNovelId} currentChapterId={currentChapterId} />
      ) : null}
    </>
  );
}
