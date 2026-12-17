import type { CompleteFn } from "../../../shared/ai/background";
import { estimateTokens } from "../../../shared/utils/tokenEstimate";
import { COMPACT_KEEP_RECENT_ROUNDS } from "../constants";
import * as chatRepo from "../data/chatRepository";
import { getEssay } from "../data/essayRepository";
import * as memoryRepo from "../data/memoryRepository";
import { getLatestProfile } from "../data/profileRepository";
import type { IeltsChatRecord } from "../types";
import { buildEssayCompactionMessages } from "./aiPrompt";

/** 按轮切分：每轮从我的一条消息开始 */
export function splitRounds(records: IeltsChatRecord[]): IeltsChatRecord[][] {
  const rounds: IeltsChatRecord[][] = [];
  for (const record of records) {
    if (record.role === "user" || rounds.length === 0) rounds.push([record]);
    else rounds[rounds.length - 1]!.push(record);
  }
  return rounds;
}

export class NothingToCompactError extends Error {
  constructor() {
    super("没有可以压缩的较早对话（最近几轮对话会保留原文）。");
  }
}

/** 这篇作文未归档对话的轮数和较早部分的 token */
export async function essayCompactionStats(
  essayId: string,
  keepRounds = COMPACT_KEEP_RECENT_ROUNDS,
): Promise<{ rounds: number; olderTokens: number }> {
  const rounds = splitRounds(await chatRepo.listChatMessages(essayId, false));
  const older = rounds.slice(0, Math.max(0, rounds.length - keepRounds)).flat();
  return {
    rounds: rounds.length,
    olderTokens: older.reduce((sum, r) => sum + estimateTokens(r.content), 0),
  };
}

/** 与小说区相同的触发条件：超过 N 轮，或完整请求超过上限 × 阈值且较早对话足够多 */
export function shouldCompact(params: {
  rounds: number;
  maxRounds: number;
  fullRequestTokens: number;
  contextLimit: number;
  threshold: number;
  olderTokens: number;
  minOlderTokens: number;
}): boolean {
  if (params.olderTokens <= 0) return false;
  if (params.rounds > params.maxRounds) return true;
  return (
    params.fullRequestTokens > params.contextLimit * params.threshold &&
    params.olderTokens >= params.minOlderTokens
  );
}

/**
 * §7.3：这篇作文较早的对话连同已有的单篇记忆交给 AI，得到新的单篇记忆（保留题目、主要问题、
 * 已给出的建议、目标分数）。成功后旧对话标为已归档（原文仍在本地，图片照常随请求发送）。
 */
export async function compactEssayConversation(params: {
  essayId: string;
  complete: CompleteFn;
  contextLimit: number;
  signal?: AbortSignal;
  keepRounds?: number;
}): Promise<{ archived: number }> {
  const keep = params.keepRounds ?? COMPACT_KEEP_RECENT_ROUNDS;
  const records = (await chatRepo.listChatMessages(params.essayId, false)).filter(
    (r) => r.status !== "streaming",
  );
  const rounds = splitRounds(records);
  const older = rounds.slice(0, Math.max(0, rounds.length - keep)).flat();
  if (older.length === 0) throw new NothingToCompactError();

  const [essay, memory, profile] = await Promise.all([
    getEssay(params.essayId),
    memoryRepo.getLatestEssayMemory(params.essayId),
    getLatestProfile(),
  ]);
  if (!essay) throw new Error("这篇作文不存在");
  const maxChars = Math.max(1000, Math.floor(params.contextLimit * 0.4));
  // 一次放不下时只压缩前面放得下的部分，其余留到下次
  let budget = maxChars * 2;
  const dialogue: Array<{ role: "user" | "assistant"; content: string }> = [];
  const included: string[] = [];
  for (const record of older) {
    const content =
      record.content.length > maxChars ? `${record.content.slice(0, maxChars)}……` : record.content;
    if (included.length > 0 && budget - content.length < 0) break;
    budget -= content.length;
    included.push(record.id);
    if (content.trim()) dialogue.push({ role: record.role, content });
  }

  const next = await params.complete(
    buildEssayCompactionMessages({
      memory: memory?.content ?? "",
      taskType: essay.taskType,
      topic: essay.topic,
      targetBand: profile?.targetBand ?? null,
      dialogue,
    }),
    params.signal,
  );
  if (params.signal?.aborted) throw new DOMException("已取消", "AbortError");
  if (!next.trim()) throw new Error("AI 没有返回单篇记忆，本次未压缩。");
  await memoryRepo.insertEssayMemory(params.essayId, next.trim());
  await chatRepo.archiveChatMessages(included);
  return { archived: included.length };
}
