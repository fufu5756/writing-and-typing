import { RECYCLE_BIN_RETENTION_DAYS } from "../../../shared/constants";
import { nowIso } from "../../../shared/utils/id";
import * as chatRepo from "../data/chatRepository";
import { deleteVersionsOfEssay } from "../data/essayVersionRepository";
import { deleteRewrite } from "../data/rewriteRepository";
import * as essayRepo from "../data/essayRepository";
import { deleteEssayMemory } from "../data/memoryRepository";
import * as scoreRepo from "../data/scoreRepository";
import type { IeltsEssay, IeltsEssaySummary, IeltsTaskType } from "../types";
import { essayLabel } from "./essayLabel";
import { deleteImages } from "./imageService";
import { countEnglishWords } from "./wordCount";

export function createEssay(taskType: IeltsTaskType, topic: string): Promise<IeltsEssay> {
  return essayRepo.insertEssay({ taskType, topic: topic.trim() });
}

export function getEssay(id: string): Promise<IeltsEssay | null> {
  return essayRepo.getEssay(id);
}

export function listEssays(): Promise<IeltsEssaySummary[]> {
  return essayRepo.listEssays(false);
}

export function listDeletedEssays(): Promise<IeltsEssaySummary[]> {
  return essayRepo.listEssays(true);
}

export function countEssays(): Promise<number> {
  return essayRepo.countEssays();
}

export async function saveEssayContent(id: string, content: string): Promise<void> {
  await essayRepo.updateEssayContent(id, content, countEnglishWords(content));
}

async function refreshScoreLabels(id: string): Promise<void> {
  const essay = await essayRepo.getEssay(id);
  if (essay) await scoreRepo.updateScoresEssayLabel(id, essayLabel(essay));
}

export async function renameEssay(id: string, title: string): Promise<void> {
  await essayRepo.updateEssayFields(id, { title: title.trim() });
  await refreshScoreLabels(id);
}

export async function updateEssayTopic(id: string, topic: string): Promise<void> {
  await essayRepo.updateEssayFields(id, { topic });
  await refreshScoreLabels(id);
}

/** §16.2.3：删除先进「最近删除」；它的分数记录保留并标注「作文已删除」（§7.5 第 9 条） */
export async function deleteEssay(id: string): Promise<void> {
  await essayRepo.setEssayDeletedAt(id, nowIso());
  await scoreRepo.setScoresEssayDeleted(id, true);
}

export async function restoreEssay(id: string): Promise<void> {
  await essayRepo.setEssayDeletedAt(id, null);
  await scoreRepo.setScoresEssayDeleted(id, false);
}

/** 彻底删除：作文、对话、图片文件、单篇记忆、批改版本、重写稿一起删；分数记录仍保留（标注作文已删除） */
export async function deleteEssayForever(id: string): Promise<void> {
  await scoreRepo.setScoresEssayDeleted(id, true);
  await deleteVersionsOfEssay(id);
  await deleteRewrite(id);
  await deleteImages(await chatRepo.listChatImagesOfEssay(id));
  await chatRepo.deleteChatMessagesOfEssay(id);
  await deleteEssayMemory(id);
  await essayRepo.hardDeleteEssay(id);
}

/** 启动时清理「最近删除」里超过 30 天的作文 */
export async function purgeExpiredEssays(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RECYCLE_BIN_RETENTION_DAYS * 86_400_000).toISOString();
  const ids = await essayRepo.listEssayIdsDeletedBefore(cutoff);
  for (const id of ids) await deleteEssayForever(id);
  return ids.length;
}

export function daysUntilPurge(deletedAt: string, now: Date = new Date()): number {
  const elapsed = (now.getTime() - new Date(deletedAt).getTime()) / 86_400_000;
  return Math.max(0, Math.ceil(RECYCLE_BIN_RETENTION_DAYS - elapsed));
}
