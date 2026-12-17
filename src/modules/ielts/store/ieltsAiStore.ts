import { create } from "zustand";
import { pickBackgroundModel, type BackgroundModel } from "../../../shared/ai/background";
import { formatAiErrorMessage } from "../../../shared/ai/types";
import type { ChatTurn } from "../../../shared/components/AiChatWindow/chatSession";
import {
  DEFAULT_AI_WINDOW_LAYOUT,
  parseLayout,
  type AiWindowLayout,
} from "../../../shared/components/AiChatWindow/layout";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { COMPACT_MAX_ROUNDS, COMPACT_MIN_OLD_TOKENS, TASK_LABELS } from "../constants";
import {
  IELTS_AI_WINDOW_PREFS_KEY,
  readIeltsSetting,
  writeIeltsSetting,
} from "../data/ieltsSettingsRepository";
import { formatBand } from "../logic/bandScores";
import { essayLabel } from "../logic/essayLabel";
import { getEssay } from "../logic/essayService";
import {
  compactEssayConversation,
  essayCompactionStats,
  NothingToCompactError,
  shouldCompact,
} from "../logic/memoryService";
import { updateProfileFromTurn } from "../logic/profileService";
import { recordTurn } from "../logic/scoreService";
import type { IeltsScoreRecord } from "../types";
import { configureIeltsChat, getIeltsChatSession } from "./ieltsChatSessions";

export interface IeltsNotice {
  id: number;
  /** 提示属于哪篇作文的对话，只在那篇的小窗口里显示 */
  essayId: string;
  kind: "profile" | "score" | "info" | "error";
  text: string;
  /** 「已更新水平档案」对应的版本，可撤销 */
  profileVersionId?: string;
}

export type ProfileTab = "profile" | "history";

interface IeltsWindowPrefs {
  open: boolean;
  layout: AiWindowLayout;
}

const DEFAULT_PREFS: IeltsWindowPrefs = { open: false, layout: DEFAULT_AI_WINDOW_LAYOUT };

function parsePrefs(raw: string | null): IeltsWindowPrefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof IeltsWindowPrefs, unknown>>;
    return {
      open: typeof parsed.open === "boolean" ? parsed.open : DEFAULT_PREFS.open,
      layout: parseLayout(parsed.layout),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

interface IeltsAiState {
  prefs: IeltsWindowPrefs | null;
  loadPrefs: () => Promise<void>;
  updatePrefs: (patch: Partial<IeltsWindowPrefs>) => void;

  notices: IeltsNotice[];
  pushNotice: (notice: Omit<IeltsNotice, "id">) => void;
  dismissNotice: (id: number) => void;

  profileDialog: ProfileTab | null;
  openProfile: (tab?: ProfileTab) => void;
  closeProfile: () => void;

  /** 档案、分数、作文「已批改」有变化时加一，界面据此重新读取 */
  dataVersion: number;
  bumpData: () => void;

  backgroundStatus: string | null;
}

let noticeId = 0;

export const useIeltsAiStore = create<IeltsAiState>((set, get) => ({
  prefs: null,
  async loadPrefs() {
    if (get().prefs) return;
    let prefs: IeltsWindowPrefs;
    try {
      prefs = parsePrefs(await readIeltsSetting(IELTS_AI_WINDOW_PREFS_KEY));
    } catch {
      prefs = { ...DEFAULT_PREFS };
    }
    if (!get().prefs) set({ prefs });
  },
  updatePrefs(patch) {
    const prefs = { ...(get().prefs ?? DEFAULT_PREFS), ...patch };
    set({ prefs });
    writeIeltsSetting(IELTS_AI_WINDOW_PREFS_KEY, JSON.stringify(prefs)).catch((error: unknown) =>
      console.warn("[ielts-ai] 保存小窗口偏好失败", error),
    );
  },

  notices: [],
  pushNotice(notice) {
    const others = get().notices.filter((n) => n.essayId !== notice.essayId);
    const own = get().notices.filter((n) => n.essayId === notice.essayId);
    set({ notices: [...others, ...[...own, { ...notice, id: ++noticeId }].slice(-5)] });
  },
  dismissNotice(id) {
    set({ notices: get().notices.filter((n) => n.id !== id) });
  },

  profileDialog: null,
  openProfile(tab = "profile") {
    set({ profileDialog: tab });
  },
  closeProfile() {
    set({ profileDialog: null });
  },

  dataVersion: 0,
  bumpData() {
    set({ dataVersion: get().dataVersion + 1 });
  },

  backgroundStatus: null,
}));

/* ───────────── 后台任务 ───────────── */

let backgroundAbort = new AbortController();
let queue: Promise<void> = Promise.resolve();
/** 每篇作文上一次请求的完整 token，判断是否需要压缩 */
const lastFullTokens = new Map<string, number>();

function backgroundModel(): BackgroundModel | null {
  const { settings, recordAiUsage } = useSettingsStore.getState();
  return pickBackgroundModel(settings, recordAiUsage);
}

/** 后台任务排队依次执行，互不重叠；失败不影响对话（§16.3.5） */
function runExclusive(status: string, task: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const signal = backgroundAbort.signal;
  const run = queue.then(async () => {
    if (signal.aborted) return;
    useIeltsAiStore.setState({ backgroundStatus: status });
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) console.warn(`[ielts-ai] ${status}失败`, error);
    } finally {
      useIeltsAiStore.setState({ backgroundStatus: null });
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

function todayKey(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function scoreLineOf(record: IeltsScoreRecord | null): string | null {
  if (!record) return null;
  return `${TASK_LABELS[record.taskType]} 总分 ${formatBand(record.overall)}（TR ${formatBand(record.taskResponse)} / CC ${formatBand(record.coherenceCohesion)} / LR ${formatBand(record.lexicalResource)} / GRA ${formatBand(record.grammaticalRange)}）`;
}

/** 让 AI 根据这一轮更新水平档案（后台自动，或关闭后台任务时手动点「更新档案」） */
export function updateProfileWithTurn(
  essayId: string,
  turn: { userText: string; assistantText: string },
  score: IeltsScoreRecord | null = null,
): Promise<void> {
  const model = backgroundModel();
  const store = useIeltsAiStore.getState();
  if (!model) {
    store.pushNotice({ essayId, kind: "error", text: "尚未配置 API Key，无法更新水平档案。" });
    return Promise.resolve();
  }
  return runExclusive("正在更新水平档案…", async (signal) => {
    const essay = await getEssay(essayId);
    if (!essay) return;
    try {
      const version = await updateProfileFromTurn({
        complete: model.complete,
        signal,
        taskType: essay.taskType,
        essayLabel: essayLabel(essay),
        userText: turn.userText,
        assistantText: turn.assistantText,
        scoreLine: scoreLineOf(score),
        today: todayKey(),
      });
      if (!version) return;
      store.pushNotice({
        essayId,
        kind: "profile",
        text: `已更新水平档案：${version.summary}`,
        profileVersionId: version.id,
      });
      store.bumpData();
    } catch (error) {
      if (signal.aborted) return;
      store.pushNotice({
        essayId,
        kind: "error",
        text: `更新水平档案失败：${formatAiErrorMessage(error)}（对话不受影响）`,
      });
    }
  });
}

/** 手动「压缩对话」或自动压缩 */
export function compactEssayNow(essayId: string, automatic = false): Promise<void> {
  const model = backgroundModel();
  const store = useIeltsAiStore.getState();
  if (!model) {
    store.pushNotice({ essayId, kind: "error", text: "尚未配置 API Key，无法压缩对话。" });
    return Promise.resolve();
  }
  return runExclusive("正在压缩作文对话…", async (signal) => {
    if (automatic) {
      const stats = await essayCompactionStats(essayId);
      const lastPlanTokens = lastFullTokens.get(essayId) ?? 0;
      const needed = shouldCompact({
        rounds: stats.rounds,
        maxRounds: COMPACT_MAX_ROUNDS,
        fullRequestTokens: lastPlanTokens,
        contextLimit: model.contextLimit,
        threshold: useSettingsStore.getState().settings.compactThreshold,
        olderTokens: stats.olderTokens,
        minOlderTokens: COMPACT_MIN_OLD_TOKENS,
      });
      if (!needed) return;
    }
    try {
      const result = await compactEssayConversation({
        essayId,
        complete: model.complete,
        contextLimit: model.contextLimit,
        signal,
        keepRounds: automatic ? undefined : 2,
      });
      store.pushNotice({
        essayId,
        kind: "info",
        text: `${automatic ? "对话较长，已自动压缩" : "已压缩"}：这篇作文较早的 ${result.archived} 条对话已归档为单篇记忆（原文仍保存在本地）。`,
      });
      await getIeltsChatSession(essayId).reload();
    } catch (error) {
      if (signal.aborted || (automatic && error instanceof NothingToCompactError)) return;
      store.pushNotice({
        essayId,
        kind: error instanceof NothingToCompactError ? "info" : "error",
        text:
          error instanceof NothingToCompactError
            ? error.message
            : `压缩失败：${formatAiErrorMessage(error)}（对话不受影响）`,
      });
    }
  });
}

/**
 * 每轮回复完成后：记录分数（不需要 AI，总是执行）；开启后台 AI 任务时再更新水平档案、按需压缩。
 * essayId 是这一轮所在的作文，不一定是当前打开的那篇。
 */
async function afterTurn(essayId: string, turn: ChatTurn): Promise<void> {
  const store = useIeltsAiStore.getState();
  lastFullTokens.set(essayId, Number(turn.plan.meta?.fullTokens ?? turn.requestTokens));
  let score: IeltsScoreRecord | null = null;
  try {
    score = await recordTurn({
      essayId,
      action: turn.user.action,
      assistantId: turn.assistant.id,
      reply: turn.assistant.content,
    });
    if (turn.user.action) store.bumpData();
    if (score) {
      store.pushNotice({
        essayId,
        kind: "score",
        text: score.isRewrite
          ? `已记录重写版分数：${scoreLineOf(score)}。分数表里标「重写版」，主趋势仍按原稿计算。`
          : `已记录分数：${scoreLineOf(score)}，可在「水平」页面查看趋势。`,
      });
    }
  } catch (error) {
    console.warn("[ielts-ai] 记录分数失败", error);
  }

  if (!useSettingsStore.getState().settings.backgroundAiTasksEnabled) return;
  if (!backgroundModel()) return;
  void updateProfileWithTurn(
    essayId,
    { userText: turn.user.content, assistantText: turn.assistant.content },
    score,
  );
  void compactEssayNow(essayId, true);
}

let uninstall: () => void = () => undefined;

function install() {
  uninstall();
  uninstall = configureIeltsChat({
    onTurnComplete: (essayId, turn) => void afterTurn(essayId, turn),
    beforeClose: () => backgroundAbort.abort(),
  });
}

install();
// 开发时热更新会重新执行本文件，先摘掉旧的回调，否则每轮回复会更新两次档案
import.meta.hot?.dispose(() => uninstall());

export function resetIeltsAiForTests(): void {
  backgroundAbort.abort();
  backgroundAbort = new AbortController();
  queue = Promise.resolve();
  lastFullTokens.clear();
  useIeltsAiStore.setState({
    prefs: null,
    notices: [],
    profileDialog: null,
    dataVersion: 0,
    backgroundStatus: null,
  });
  install();
}

/** 测试用：等后台队列跑完 */
export function waitForIeltsBackgroundTasks(): Promise<void> {
  return queue;
}
