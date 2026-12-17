import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AiChatWindow,
  type AiChatWindowConfig,
  type AiQuickAction,
} from "../../../shared/components/AiChatWindow";
import type { ChatMessage } from "../../../shared/components/AiChatWindow/chatSession";
import { errorMessage, showToast } from "../../../shared/components/feedback/feedbackStore";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { IMAGES_PER_MESSAGE } from "../constants";
import { IELTS_SYSTEM_PROMPT, QUICK_ACTIONS, REWRITE_ACTION_MARK } from "../logic/aiPrompt";
import { buildIeltsRequest } from "../logic/contextAssembly";
import { saveReviewVersion } from "../logic/essayVersions";
import { prepareChatImage } from "../logic/imageService";
import { rememberInProfile, undoProfileUpdate } from "../logic/profileService";
import {
  compactEssayNow,
  updateProfileWithTurn,
  useIeltsAiStore,
  type IeltsNotice,
} from "../store/ieltsAiStore";
import { getIeltsChatSession } from "../store/ieltsChatSessions";
import { PhraseSaveDialog } from "./PhraseSaveDialog";
import { selectedPhraseText } from "../logic/phraseSelection";

interface IeltsAiAssistantProps {
  essayId: string;
  /** 编辑器里最新的正文（判断是否为空） */
  getContent: () => string;
  /** 正在写重写稿时，快捷按钮评的是重写稿，分数记成「重写版」 */
  isRewriting?: () => boolean;
  /** 读取资料前把未保存的题目和正文写入数据库 */
  flush: () => Promise<boolean>;
  /** 每次写入数据库后加一，用来刷新「AI 本次看到」（含正文字数） */
  saveCount: number;
}

/** 最近一轮完整的提问和回复（关闭后台任务时「更新档案」用） */
function lastTurn(messages: ChatMessage[]): { userText: string; assistantText: string } | null {
  for (let i = messages.length - 1; i > 0; i -= 1) {
    const reply = messages[i]!;
    const question = messages[i - 1]!;
    if (
      reply.role === "assistant" &&
      question.role === "user" &&
      reply.content.trim() &&
      (reply.status === "done" || reply.status === "stopped")
    ) {
      return { userText: question.content, assistantText: reply.content };
    }
  }
  return null;
}

/**
 * 雅思 AI 纠错辅导小窗口（§7.3）：每篇作文一段对话，按 §7.5 第 7 条组装资料（水平档案、最近分数、
 * 当前作文、单篇记忆、近期对话）。离开页面、切换作文、收起都不中断（§5.5.1 同样的规则）。
 */
export function IeltsAiAssistant({
  essayId,
  getContent,
  isRewriting,
  flush,
  saveCount,
}: IeltsAiAssistantProps) {
  const prefs = useIeltsAiStore((s) => s.prefs);
  const loadPrefs = useIeltsAiStore((s) => s.loadPrefs);
  const updatePrefs = useIeltsAiStore((s) => s.updatePrefs);
  const allNotices = useIeltsAiStore((s) => s.notices);
  const dismissNotice = useIeltsAiStore((s) => s.dismissNotice);
  const openProfile = useIeltsAiStore((s) => s.openProfile);
  const [phraseDraft, setPhraseDraft] = useState<string | null>(null);
  const dataVersion = useIeltsAiStore((s) => s.dataVersion);
  const backgroundStatus = useIeltsAiStore((s) => s.backgroundStatus);
  const backgroundEnabled = useSettingsStore((s) => s.settings.backgroundAiTasksEnabled);
  const session = getIeltsChatSession(essayId);
  const chat = useSyncExternalStore(session.subscribe, session.getState);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  if (!prefs) return null;

  const notices = allNotices.filter((notice) => notice.essayId === essayId);

  const config: AiChatWindowConfig = {
    title: "雅思 AI 辅导",
    systemPrompt: IELTS_SYSTEM_PROMPT,
    emptyKeyHint: "尚未配置 API Key，请先在设置中填写。写作文、计时、字数统计不受影响。",
    previewVersion: `${essayId}|${dataVersion}|${saveCount}`,
    preview: async ({ history, contextLimit, supportsImages }) => {
      await flush();
      const plan = await buildIeltsRequest(essayId, {
        text: "",
        history,
        contextLimit,
        images: [],
        supportsImages,
      });
      return { tokens: Number(plan.meta?.fullTokens ?? 0), label: plan.label };
    },
    buildRequest: async (input) => {
      if (!(await flush())) {
        console.warn("[ielts-ai] 读取资料前保存失败，本次资料里可能缺少最新的修改");
      }
      // §7.3 修改前后对比：保存这次批改时的正文；保存失败不影响提问
      try {
        if (await saveReviewVersion(essayId, input.action)) useIeltsAiStore.getState().bumpData();
      } catch (error) {
        console.warn("[ielts-ai] 保存批改版本失败", error);
      }
      return buildIeltsRequest(essayId, input);
    },
  };

  const rewriting = isRewriting?.() === true;
  const quickActions: AiQuickAction[] = QUICK_ACTIONS.map((action) => ({
    id: rewriting ? `${action.id}${REWRITE_ACTION_MARK}` : action.id,
    label: action.label,
    text: action.text,
    title: rewriting ? `${action.text}（针对重写稿）` : action.text,
    check: () =>
      getContent().trim()
        ? null
        : rewriting
          ? `请先写重写稿，再点「${action.label}」。`
          : `请先写作文，再点「${action.label}」。`,
  }));

  const remember = async (message: ChatMessage) => {
    try {
      const version = await rememberInProfile(message.content);
      const store = useIeltsAiStore.getState();
      store.pushNotice({
        essayId,
        kind: "profile",
        text: "已把这条加入水平档案（作为手动内容保留）",
        profileVersionId: version.id,
      });
      store.bumpData();
    } catch (error) {
      showToast(`记住失败：${errorMessage(error)}`, "error");
    }
  };

  const undo = async (notice: IeltsNotice) => {
    if (!notice.profileVersionId) return;
    try {
      await undoProfileUpdate(notice.profileVersionId);
      dismissNotice(notice.id);
      useIeltsAiStore.getState().bumpData();
      showToast("已撤销这次档案更新", "success");
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
  };

  const manualUpdate = () => {
    const turn = lastTurn(session.getState().messages);
    if (!turn) {
      showToast("这篇作文还没有可以用来更新档案的对话。", "error");
      return;
    }
    void updateProfileWithTurn(essayId, turn);
  };

  const noticeList =
    notices.length > 0 || backgroundStatus ? (
      <div className="ai-notices">
        {notices.map((notice) => (
          <div
            key={notice.id}
            className={`ai-notice ai-notice-${notice.kind === "error" ? "error" : notice.kind === "info" ? "info" : "ok"}`}
            role="status"
          >
            <span>{notice.text}</span>
            {notice.profileVersionId ? (
              <>
                <button type="button" className="ai-msg-action" onClick={() => void undo(notice)}>
                  撤销
                </button>
                <button
                  type="button"
                  className="ai-msg-action"
                  onClick={() => {
                    dismissNotice(notice.id);
                    openProfile("profile");
                  }}
                >
                  查看档案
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
        key={essayId}
        open={prefs.open}
        onOpenChange={(open) => updatePrefs({ open })}
        layout={prefs.layout}
        onLayoutChange={(layout) => updatePrefs({ layout })}
        session={session}
        config={config}
        quickActions={quickActions}
        imageInput={{ prepare: prepareChatImage, maxPerMessage: IMAGES_PER_MESSAGE }}
        headerActions={
          <button
            type="button"
            className="btn btn-ghost"
            title="跨所有作文的学生水平档案：查看、修改、目标分数、历史版本"
            onClick={() => openProfile()}
          >
            档案
          </button>
        }
        listHeader={
          chat.archivedCount > 0 ? (
            <p className="ai-window-hint">
              这篇作文较早的 {chat.archivedCount} 条对话已压缩为单篇记忆并归档（原文仍保存在本地，
              之前发过的图片照常发给 AI）。
            </p>
          ) : null
        }
        messageActions={(message) => (
          <>
            {message.role === "assistant" ? (
              <button
                type="button"
                className="ai-msg-action"
                title="把选中的文字或整条回复加入短语本"
                onClick={(event) => {
                  const root = event.currentTarget.closest(".ai-window");
                  setPhraseDraft(selectedPhraseText(root) || message.content);
                }}
              >
                加入短语本
              </button>
            ) : null}
            <button
              type="button"
              className="ai-msg-action"
              title="把这条加入水平档案"
              onClick={() => void remember(message)}
            >
              记住这条
            </button>
          </>
        )}
        notices={noticeList}
        footerActions={
          <>
            {!backgroundEnabled ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={chat.streaming || Boolean(backgroundStatus)}
                title="后台 AI 任务已关闭：根据最近一轮对话手动更新水平档案"
                onClick={manualUpdate}
              >
                更新档案
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={chat.streaming || Boolean(backgroundStatus)}
              title="把这篇作文较早的对话整理成单篇记忆（原文归档保存，不删除）"
              onClick={() => void compactEssayNow(essayId)}
            >
              压缩对话
            </button>
          </>
        }
      />
      {phraseDraft !== null ? (
        <PhraseSaveDialog initialContent={phraseDraft} onClose={() => setPhraseDraft(null)} />
      ) : null}
    </>
  );
}
