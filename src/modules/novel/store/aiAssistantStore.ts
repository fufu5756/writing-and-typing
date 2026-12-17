import { create } from "zustand";
import { pickBackgroundModel, type BackgroundModel } from "../../../shared/ai/background";
import { ChatSession, type ChatTurn } from "../../../shared/components/AiChatWindow/chatSession";
import { CLOSE_FLUSH_TIMEOUT_MS } from "../../../shared/components/AiChatWindow/sessionRegistry";
import { formatAiErrorMessage } from "../../../shared/ai/types";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { registerBeforeClose } from "../../../shared/utils/closeGuard";
import { CLOSE_ORDER_STOP_AI, COMPACT_MAX_ROUNDS, COMPACT_MIN_OLD_TOKENS } from "../constants";
import {
  DEFAULT_NOVEL_AI_WINDOW_PREFS,
  loadAiWindowPrefs,
  saveAiWindowPrefs,
  type NovelAiWindowPrefs,
} from "../logic/aiWindowPrefs";
import { createNovelChatPersistence } from "../logic/chatHistoryService";
import {
  compactConversation,
  compactionStats,
  extractNotesFromTurn,
  NothingToCompactError,
  shouldCompact,
} from "../logic/memoryService";
import { refreshStaleSummaries } from "../logic/summaryService";

export type MemoryTab = "notes" | "core" | "summaries" | "history";

export interface AiNotice {
  id: number;
  kind: "remembered" | "info" | "error";
  text: string;
  /** 「已记住」提示对应的交代事项，可撤销或修改 */
  noteId?: string;
}

interface AiAssistantState {
  /** null 表示还没从数据库读出来 */
  prefs: NovelAiWindowPrefs | null;
  load: () => Promise<void>;
  update: (patch: Partial<NovelAiWindowPrefs>) => void;

  /** 「问 AI」：打开小窗口并聚焦输入框 */
  inputRequest: { text: string; nonce: number } | null;
  askAboutSelection: () => void;

  notices: AiNotice[];
  pushNotice: (notice: Omit<AiNotice, "id">) => void;
  dismissNotice: (id: number) => void;

  memoryDialog: { tab: MemoryTab; editNoteId?: string } | null;
  openMemory: (tab?: MemoryTab, editNoteId?: string) => void;
  closeMemory: () => void;
  /** 记忆、交代、摘要有变化时加一，小窗口据此刷新上下文用量 */
  memoryVersion: number;
  bumpMemory: () => void;

  /** 后台任务进行中时的说明，例如「正在压缩记忆…」 */
  backgroundStatus: string | null;
  compactNow: () => Promise<void>;
}

let noticeId = 0;

/**
 * 书架和工作台共用一份小窗口偏好和一段对话。对话（含正在生成的回复）放在这里而不是组件里：
 * 切换页面、离开小说区、收起小窗口都不会中断回复；只有关闭软件或点「停止」才结束（§5.5.1）。
 */
export const useAiAssistantStore = create<AiAssistantState>((set, get) => ({
  prefs: null,
  async load() {
    if (get().prefs) return;
    let prefs: NovelAiWindowPrefs;
    try {
      prefs = await loadAiWindowPrefs();
    } catch {
      prefs = { ...DEFAULT_NOVEL_AI_WINDOW_PREFS };
    }
    if (!get().prefs) set({ prefs });
  },
  update(patch) {
    const prefs = { ...(get().prefs ?? DEFAULT_NOVEL_AI_WINDOW_PREFS), ...patch };
    set({ prefs });
    saveAiWindowPrefs(prefs).catch((error: unknown) =>
      console.warn("[novel-ai] 保存小窗口偏好失败", error),
    );
  },

  inputRequest: null,
  askAboutSelection() {
    get().update({ open: true, attachPosition: true });
    set({ inputRequest: { text: "", nonce: (get().inputRequest?.nonce ?? 0) + 1 } });
  },

  notices: [],
  pushNotice(notice) {
    set({ notices: [...get().notices, { ...notice, id: ++noticeId }].slice(-5) });
  },
  dismissNotice(id) {
    set({ notices: get().notices.filter((n) => n.id !== id) });
  },

  memoryDialog: null,
  openMemory(tab = "notes", editNoteId) {
    set({ memoryDialog: { tab, editNoteId } });
  },
  closeMemory() {
    set({ memoryDialog: null });
  },
  memoryVersion: 0,
  bumpMemory() {
    set({ memoryVersion: get().memoryVersion + 1 });
  },

  backgroundStatus: null,
  async compactNow() {
    const model = backgroundModel();
    if (!model) {
      get().pushNotice({ kind: "error", text: "尚未配置 API Key，无法压缩记忆。" });
      return;
    }
    await runExclusive("正在压缩记忆…", async (signal) => {
      try {
        const result = await compactConversation({
          complete: model.complete,
          contextLimit: model.contextLimit,
          signal,
          keepRounds: 2,
        });
        get().pushNotice({
          kind: "info",
          text: `已压缩记忆：较早的 ${result.archived} 条对话已归档（原文仍可在「记忆 › 对话记录」查看）。`,
        });
        get().bumpMemory();
        await getNovelChatSession().reload();
      } catch (error) {
        if (signal.aborted) return;
        get().pushNotice({
          kind: error instanceof NothingToCompactError ? "info" : "error",
          text:
            error instanceof NothingToCompactError
              ? error.message
              : `压缩失败：${formatAiErrorMessage(error)}（对话不受影响）`,
        });
      }
    });
  },
}));

/* ───────────── 全局对话与后台任务 ───────────── */

let session: ChatSession | null = null;
let backgroundAbort = new AbortController();
let queue: Promise<void> = Promise.resolve();

function backgroundModel(): BackgroundModel | null {
  const { settings, recordAiUsage } = useSettingsStore.getState();
  return pickBackgroundModel(settings, recordAiUsage);
}

/** 后台任务排队依次执行，互不重叠 */
function runExclusive(status: string, task: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const signal = backgroundAbort.signal;
  const run = queue.then(async () => {
    if (signal.aborted) return;
    useAiAssistantStore.setState({ backgroundStatus: status });
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) console.warn(`[novel-ai] ${status}失败`, error);
    } finally {
      useAiAssistantStore.setState({ backgroundStatus: null });
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** §5.5.3、§16.3：每轮回复后在后台提取交代、按需压缩、补齐摘要；关闭「后台 AI 任务」时全部改为手动 */
function afterTurn(turn: ChatTurn): void {
  if (!useSettingsStore.getState().settings.backgroundAiTasksEnabled) return;
  const model = backgroundModel();
  if (!model) return;
  const meta = turn.plan.meta ?? {};
  const store = useAiAssistantStore.getState();

  void runExclusive("正在记录交代事项…", async (signal) => {
    const added = await extractNotesFromTurn({
      complete: model.complete,
      signal,
      userText: turn.user.content,
      assistantText: turn.assistant.content,
      messageId: turn.user.id,
      novelId: meta.novelId ?? null,
      chapterId: meta.chapterId ?? null,
      currentNovelTitle: meta.novelTitle ?? null,
      currentChapterLabel: meta.chapterLabel ?? null,
    });
    for (const note of added) {
      store.pushNotice({ kind: "remembered", text: `已记住：${note.content}`, noteId: note.id });
    }
    if (added.length > 0) store.bumpMemory();
  });

  void runExclusive("正在压缩记忆…", async (signal) => {
    const stats = await compactionStats();
    const threshold = useSettingsStore.getState().settings.compactThreshold;
    const needed = shouldCompact({
      rounds: stats.rounds,
      maxRounds: COMPACT_MAX_ROUNDS,
      fullRequestTokens: Number(meta.fullTokens ?? 0),
      contextLimit: model.contextLimit,
      threshold,
      olderTokens: stats.olderTokens,
      minOlderTokens: COMPACT_MIN_OLD_TOKENS,
    });
    if (!needed) return;
    try {
      const result = await compactConversation({
        complete: model.complete,
        contextLimit: model.contextLimit,
        signal,
        omittedChapters: meta.omittedSummary || undefined,
      });
      store.pushNotice({
        kind: "info",
        text: `对话较长，已自动压缩记忆：较早的 ${result.archived} 条对话已归档（原文仍保存在本地）。`,
      });
      store.bumpMemory();
      await getNovelChatSession().reload();
    } catch (error) {
      if (signal.aborted || error instanceof NothingToCompactError) return;
      store.pushNotice({
        kind: "error",
        text: `自动压缩记忆失败：${formatAiErrorMessage(error)}（对话不受影响，可稍后手动压缩）`,
      });
    }
  });

  void runExclusive("正在更新章节摘要…", async (signal) => {
    const updated = await refreshStaleSummaries({
      complete: model.complete,
      contextLimit: model.contextLimit,
      signal,
      skipChapterId: meta.chapterId ?? null,
    });
    if (updated > 0) store.bumpMemory();
  });
}

/** 手动「更新摘要」等任务也走同一个队列 */
export function runMemoryTask(
  status: string,
  task: (model: BackgroundModel, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const model = backgroundModel();
  if (!model) {
    useAiAssistantStore
      .getState()
      .pushNotice({ kind: "error", text: "尚未配置 API Key，无法使用 AI 整理记忆。" });
    return Promise.resolve();
  }
  return runExclusive(status, (signal) => task(model, signal));
}

export function getNovelChatSession(): ChatSession {
  if (session) return session;
  const created = new ChatSession(createNovelChatPersistence());
  session = created;
  created.onTurnComplete(afterTurn);
  // 浏览器里刷新 / 关闭页面：同步停止（已生成的部分每秒写一次库，下次启动时标为已停止）
  created.attachPageHide();
  registerBeforeClose(async () => {
    backgroundAbort.abort();
    await Promise.race([
      created.stopAndFlush(),
      new Promise((resolve) => setTimeout(resolve, CLOSE_FLUSH_TIMEOUT_MS)),
    ]);
    return true;
  }, CLOSE_ORDER_STOP_AI);
  return created;
}

export function resetNovelAiForTests(): void {
  session?.dispose();
  session = null;
  backgroundAbort.abort();
  backgroundAbort = new AbortController();
  queue = Promise.resolve();
  useAiAssistantStore.setState({
    prefs: null,
    inputRequest: null,
    notices: [],
    memoryDialog: null,
    memoryVersion: 0,
    backgroundStatus: null,
  });
}
