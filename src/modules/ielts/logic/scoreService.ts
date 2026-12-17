import { getEssay, markEssayReviewed } from "../data/essayRepository";
import * as scoreRepo from "../data/scoreRepository";
import type { IeltsScoreRecord, IeltsTaskType } from "../types";
import { isRewriteAction, isScoredAction, quickActionOf } from "./aiPrompt";
import { parseBandScores } from "./bandScores";
import { essayLabel } from "./essayLabel";

export function listScoreRecords(): Promise<IeltsScoreRecord[]> {
  return scoreRepo.listScoreRecords();
}

/**
 * 每轮回复完成后调用：快捷按钮发出的一轮标记作文「已批改」；
 * 「全面批改」「评估分数」的回复里读到分数时记一条分数记录（§7.5 第 3 条，同一回复只记一次）。
 */
export async function recordTurn(params: {
  essayId: string;
  action: string | undefined;
  assistantId: string;
  reply: string;
  at?: string;
}): Promise<IeltsScoreRecord | null> {
  if (!quickActionOf(params.action)) return null;
  await markEssayReviewed(params.essayId, params.at);
  if (!isScoredAction(params.action)) return null;
  const scores = parseBandScores(params.reply);
  if (!scores) return null;
  const essay = await getEssay(params.essayId);
  if (!essay) return null;
  return scoreRepo.insertScoreRecord({
    essayId: essay.id,
    essayLabel: essayLabel(essay),
    messageId: params.assistantId,
    taskType: essay.taskType,
    scores,
    createdAt: params.at,
    isRewrite: isRewriteAction(params.action),
  });
}

export function scoresOfTask(records: IeltsScoreRecord[], task: IeltsTaskType): IeltsScoreRecord[] {
  return records.filter((r) => r.taskType === task);
}

/** 主趋势只看原稿的第一次评分，重写版另记、默认不画进折线 */
export function firstAttemptScores(records: IeltsScoreRecord[]): IeltsScoreRecord[] {
  return records.filter((r) => !r.isRewrite);
}
