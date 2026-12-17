import { replyReserveTokens } from "../../../shared/ai/background";
import type { AiImage, AiMessage } from "../../../shared/ai/types";
import type {
  ChatBuildInput,
  ChatImage,
  ChatMessage,
  ChatRequestPlan,
} from "../../../shared/components/AiChatWindow/chatSession";
import { estimateMessagesTokens } from "../../../shared/utils/tokenEstimate";
import { MIN_WORDS, RECENT_SCORES_IN_CONTEXT, TASK_LABELS } from "../constants";
import * as chatRepo from "../data/chatRepository";
import { getEssay } from "../data/essayRepository";
import { getLatestEssayMemory } from "../data/memoryRepository";
import { getLatestProfile } from "../data/profileRepository";
import { listRecentScoreRecords } from "../data/scoreRepository";
import { getRewrite } from "../data/rewriteRepository";
import type { IeltsChatRecord, IeltsEssay, IeltsProfileVersion, IeltsScoreRecord } from "../types";
import {
  COMPARE_REWRITE_ACTION,
  IELTS_SYSTEM_PROMPT,
  isRewriteAction,
  quickActionOf,
} from "./aiPrompt";
import { formatBand } from "./bandScores";
import { loadImages } from "./imageService";
import { countEnglishWords } from "./wordCount";

function toAiImages(images: ChatImage[] | undefined): AiImage[] | undefined {
  if (!images?.length) return undefined;
  return images.map((i) => ({ mimeType: i.mimeType, dataBase64: i.dataBase64 }));
}

export function formatProfile(profile: IeltsProfileVersion | null): string {
  const target = profile?.targetBand != null ? formatBand(profile.targetBand) : "未填写";
  const content = profile?.content.trim();
  if (!content) {
    return `【学生水平档案】\n（档案为空：这是第一次评估。只根据当前作文判断，不要编造以往水平，并说明这是第一次记录。）\n目标分数：${target}`;
  }
  return `【学生水平档案】\n${content}\n目标分数：${target}`;
}

export function formatScores(records: IeltsScoreRecord[]): string {
  if (records.length === 0) return "【最近的分数记录】\n暂无分数记录。";
  const lines = records.map((r) => {
    const date = r.createdAt.slice(0, 10);
    const label = `${r.essayLabel || "未命名作文"}${r.essayDeleted ? "（作文已删除）" : ""}${r.isRewrite ? "（重写版）" : ""}`;
    return `- ${date} ${TASK_LABELS[r.taskType]}「${label}」：总分 ${formatBand(r.overall)}（TR ${formatBand(r.taskResponse)} / CC ${formatBand(r.coherenceCohesion)} / LR ${formatBand(r.lexicalResource)} / GRA ${formatBand(r.grammaticalRange)}）`;
  });
  return `【最近的分数记录】（从早到晚，最近 ${records.length} 次，仅供参考，非官方评分）\n${lines.join("\n")}`;
}

export function formatEssay(essay: IeltsEssay): string {
  const words = countEnglishWords(essay.content);
  return `【当前作文】
类型：${TASK_LABELS[essay.taskType]}（要求至少 ${MIN_WORDS[essay.taskType]} 词）
题目：
${essay.topic.trim() || "（未填写题目）"}
正文（${words} 词）：
${essay.content.trim() || "（正文为空，学生还没有开始写）"}`;
}

export interface IeltsContextInput {
  essay: IeltsEssay;
  profile: IeltsProfileVersion | null;
  scores: IeltsScoreRecord[];
  memory: string;
  history: ChatMessage[];
  /** 这篇作文已归档对话里发过的图片（未归档的在 history 各自的消息上） */
  archivedImages: ChatImage[];
  text: string;
  images: ChatImage[];
  action?: string;
  supportsImages: boolean;
  contextLimit: number;
}

/**
 * §7.5 第 7 条的组装顺序：系统提示词 → 全局水平档案 → 最近的分数记录 → 当前作文 → 单篇记忆和近期对话 → 本次消息。
 * 放不下时优先保留水平档案、当前作文全文和分数记录，从最早的对话开始省略。
 * §7.3：这篇作文之前发过的图片每次都一起发送（模型不支持看图时不发，并告诉 AI 它看不到）。
 */
export function assembleIeltsContext(input: IeltsContextInput): ChatRequestPlan {
  const historyImageCount = input.history.reduce((n, m) => n + (m.images?.length ?? 0), 0);
  const earlierImageCount = historyImageCount + input.archivedImages.length;
  const sendImages = input.supportsImages;

  const system: AiMessage[] = [
    { role: "system", content: IELTS_SYSTEM_PROMPT },
    { role: "system", content: formatProfile(input.profile) },
    { role: "system", content: formatScores(input.scores) },
    { role: "system", content: formatEssay(input.essay) },
  ];
  if (!sendImages && earlierImageCount > 0) {
    system.push({
      role: "system",
      content: `这篇作文之前的对话里有 ${earlierImageCount} 张图片，但当前模型不支持看图，这次请求没有附带这些图片，你看不到它们。如果问题需要看图（如 Task 1 的图表），请直接告诉学生换一个支持看图的模型，不要猜测或编造图片内容。`,
    });
  }

  const action = quickActionOf(input.action);
  const finalText = action ? `${input.text}\n\n${action.instructions}` : input.text;
  const finalMessage = (carried: ChatImage[]): AiMessage => {
    const earlier = [...input.archivedImages, ...carried];
    const images = sendImages ? [...earlier, ...input.images] : [];
    const note =
      sendImages && earlier.length > 0
        ? `\n\n（附图说明：前 ${earlier.length} 张是这篇作文之前对话里发过的图片${input.images.length > 0 ? `，后 ${input.images.length} 张是这次新附加的` : ""}。）`
        : "";
    return {
      role: "user",
      content: `${finalText}${note}`,
      ...(images.length > 0 ? { images: toAiImages(images) } : {}),
    };
  };

  const memoryMessage: AiMessage | null = input.memory.trim()
    ? {
        role: "system",
        content: `【这篇作文的单篇记忆】（较早对话的要点）\n${input.memory.trim()}`,
      }
    : null;

  // 图片不参与省略：放不下的旧消息上的图片改为随本次消息发送
  const allEarlier = input.history.flatMap((m) => m.images ?? []);
  const budget = input.contextLimit - replyReserveTokens(input.contextLimit);
  let used = estimateMessagesTokens([...system, finalMessage(sendImages ? allEarlier : [])]);
  const includeMemory = memoryMessage && used + estimateMessagesTokens([memoryMessage]) <= budget;
  if (includeMemory) used += estimateMessagesTokens([memoryMessage]);

  const historyMessages: AiMessage[] = [];
  let omitted = 0;
  for (let i = input.history.length - 1; i >= 0; i -= 1) {
    const m = input.history[i]!;
    const message: AiMessage = { role: m.role, content: m.content };
    const cost = estimateMessagesTokens([message]);
    if (used + cost > budget) {
      omitted = i + 1;
      break;
    }
    used += cost;
    historyMessages.unshift(
      sendImages && m.images?.length ? { ...message, images: toAiImages(m.images) } : message,
    );
  }
  const carried = input.history.slice(0, omitted).flatMap((m) => m.images ?? []);

  const messages = [
    ...system,
    ...(includeMemory && memoryMessage ? [memoryMessage] : []),
    ...historyMessages,
    finalMessage(carried),
  ];

  const parts = [
    input.profile?.content.trim() ? "水平档案" : "水平档案（空）",
    `最近 ${input.scores.length} 次分数`,
    `当前作文全文（${countEnglishWords(input.essay.content)} 词）`,
  ];
  if (includeMemory) parts.push("单篇记忆");
  if (historyMessages.length > 0) parts.push(`近期对话 ${historyMessages.length} 条`);
  const sentImages = sendImages ? earlierImageCount + input.images.length : 0;
  if (sentImages > 0) parts.push(`图片 ${sentImages} 张`);
  let label = `AI 本次看到：${parts.join("、")}`;
  if (omitted > 0) label += `；较早的 ${omitted} 条对话放不下，已省略`;
  if (!sendImages && earlierImageCount > 0) {
    label += `；之前的 ${earlierImageCount} 张图片未发送（当前模型不支持看图）`;
  }

  return {
    messages,
    label,
    meta: {
      essayId: input.essay.id,
      fullTokens: String(estimateMessagesTokens(messages)),
    },
  };
}

/** 最近一次快捷按钮批改的回复原文（含已归档的对话） */
export function lastReviewText(messages: IeltsChatRecord[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (
      message.role === "assistant" &&
      message.content.trim() &&
      (message.status === "done" || message.status === "stopped") &&
      quickActionOf(message.action ?? undefined)
    ) {
      return message.content;
    }
  }
  return "";
}

export function formatRewriteCompare(params: {
  essay: IeltsEssay;
  rewrite: string;
  review: string;
}): string {
  return `【重写对比】请对照下面三部分，说明重写稿相对原稿有哪些进步、还有哪些问题。不要替学生再写一篇全文。
类型：${TASK_LABELS[params.essay.taskType]}
题目：
${params.essay.topic.trim() || "（未填写题目）"}

【原稿】
${params.essay.content.trim() || "（原稿为空）"}

【上次批改意见】
${params.review.trim() || "（没有找到上次批改意见）"}

【重写稿】
${params.rewrite.trim() || "（重写稿为空）"}`;
}

/** 读取这篇作文的资料并组装本次请求 */
export async function buildIeltsRequest(
  essayId: string,
  input: ChatBuildInput,
): Promise<ChatRequestPlan> {
  const essay = await getEssay(essayId);
  if (!essay) throw new Error("这篇作文不存在或已被删除");
  const rewrite = await getRewrite(essayId);
  const comparing = input.action === COMPARE_REWRITE_ACTION;
  const scoringRewrite = isRewriteAction(input.action);
  if ((comparing || scoringRewrite) && !rewrite) {
    throw new Error("还没有重写稿，请先点「重写一遍」。");
  }
  const [profile, scores, memory, allImages] = await Promise.all([
    getLatestProfile(),
    listRecentScoreRecords(RECENT_SCORES_IN_CONTEXT),
    getLatestEssayMemory(essayId),
    chatRepo.listChatImagesOfEssay(essayId),
  ]);
  const inHistory = new Set(input.history.flatMap((m) => (m.images ?? []).map((i) => i.id)));
  const pendingIds = new Set(input.images.map((i) => i.id));
  const archivedRecords = allImages.filter((r) => !inHistory.has(r.id) && !pendingIds.has(r.id));
  const archivedImages = input.supportsImages
    ? await loadImages(archivedRecords)
    : archivedRecords.map((r) => ({ id: r.id, mimeType: r.mimeType, dataBase64: "" }));
  if (comparing && rewrite) {
    const messages = await chatRepo.listChatMessages(essayId, null);
    const plan = assembleIeltsContext({
      essay: { ...essay, content: rewrite.content },
      profile,
      scores,
      memory: memory?.content ?? "",
      history: input.history,
      archivedImages,
      text: `${input.text}\n\n${formatRewriteCompare({
        essay,
        rewrite: rewrite.content,
        review: lastReviewText(messages),
      })}`,
      images: input.images,
      supportsImages: input.supportsImages,
      contextLimit: input.contextLimit,
    });
    return {
      ...plan,
      label: `${plan.label}；含原稿、上次批改意见和重写稿`,
    };
  }

  const current = scoringRewrite && rewrite ? { ...essay, content: rewrite.content } : essay;
  const plan = assembleIeltsContext({
    essay: current,
    profile,
    scores,
    memory: memory?.content ?? "",
    history: input.history,
    archivedImages,
    text: scoringRewrite
      ? `${input.text}\n\n（这是重写稿，不是原稿。原稿如下：）\n${essay.content}`
      : input.text,
    images: input.images,
    action: input.action,
    supportsImages: input.supportsImages,
    contextLimit: input.contextLimit,
  });
  return plan;
}
