import type { CompleteFn } from "../../../shared/ai/background";
import {
  BAND_MAX,
  BAND_MIN,
  BAND_STEP,
  PROFILE_SUMMARY_MAX_CHARS,
  REMEMBER_MAX_CHARS,
} from "../constants";
import * as repo from "../data/profileRepository";
import type { IeltsProfileVersion, IeltsTaskType } from "../types";
import { buildProfileUpdateMessages, parseProfileUpdate } from "./aiPrompt";
import { computeUserLines, ensureUserLines } from "./userLines";

export function getProfile(): Promise<IeltsProfileVersion | null> {
  return repo.getLatestProfile();
}

export function listProfileVersions(): Promise<IeltsProfileVersion[]> {
  return repo.listProfileVersions();
}

/** 目标分数：0–9、以 0.5 为单位；空白表示不填 */
export function parseTargetBand(raw: string): number | null | "invalid" {
  const text = raw.trim();
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < BAND_MIN || value > BAND_MAX) return "invalid";
  if (Math.abs(value / BAND_STEP - Math.round(value / BAND_STEP)) > 1e-9) return "invalid";
  return value;
}

/** 我在「水平档案」面板里保存：新写的行记为手动行，以后 AI 更新必须保留 */
export async function saveProfileByUser(
  content: string,
  targetBand: number | null,
): Promise<IeltsProfileVersion> {
  const latest = await repo.getLatestProfile();
  return repo.insertProfileVersion({
    content: content.trim(),
    targetBand,
    userLines: computeUserLines(latest?.content ?? "", latest?.userLines ?? [], content),
    editedByUser: true,
    reason: "manual",
  });
}

/** 回退到某个历史版本（作为新版本保存，历史不丢） */
export async function restoreProfileVersion(id: string): Promise<IeltsProfileVersion | null> {
  const target = await repo.getProfileVersion(id);
  if (!target) return null;
  return repo.insertProfileVersion({
    content: target.content,
    targetBand: target.targetBand,
    userLines: target.userLines,
    editedByUser: target.editedByUser,
    reason: "restore",
    summary: `回退到第 ${target.version} 版`,
  });
}

export class ProfileChangedError extends Error {
  constructor() {
    super("水平档案之后又改过，不能直接撤销；可以在「水平档案 › 历史版本」里回退。");
  }
}

/**
 * 撤销某次更新（AI 自动更新或「记住这条」）：把它之前的那一版存为新版本。
 * 这次更新之后档案又改过时不撤销，避免把后来的修改一起丢掉。
 */
export async function undoProfileUpdate(versionId: string): Promise<IeltsProfileVersion> {
  const versions = await repo.listProfileVersions();
  const latest = versions[0];
  if (!latest || latest.id !== versionId) throw new ProfileChangedError();
  const previous = versions[1];
  return repo.insertProfileVersion({
    content: previous?.content ?? "",
    targetBand: previous?.targetBand ?? latest.targetBand,
    userLines: previous?.userLines ?? [],
    editedByUser: previous?.editedByUser ?? false,
    reason: "undo",
    summary: `撤销第 ${latest.version} 版的更新`,
  });
}

/** 「记住这条」：把一条消息加入档案，作为我手动写入的内容保留 */
export async function rememberInProfile(text: string): Promise<IeltsProfileVersion> {
  const latest = await repo.getLatestProfile();
  const clean = text.trim().replace(/\s*\n\s*/g, " ");
  const line = `- 记住：${clean.length > REMEMBER_MAX_CHARS ? `${clean.slice(0, REMEMBER_MAX_CHARS)}……` : clean}`;
  const content = `${(latest?.content ?? "").trim()}\n${line}`.trim();
  return repo.insertProfileVersion({
    content,
    targetBand: latest?.targetBand ?? null,
    userLines: [...(latest?.userLines ?? []), line],
    editedByUser: true,
    reason: "remember",
    summary: "记住了一条内容",
  });
}

function shortSummary(summary: string): string {
  const one = summary.replace(/\s+/g, " ").trim() || "档案已更新";
  return one.length > PROFILE_SUMMARY_MAX_CHARS
    ? `${one.slice(0, PROFILE_SUMMARY_MAX_CHARS)}…`
    : one;
}

/**
 * §7.5 第 4 条：每轮对话结束后在后台让 AI 更新全局水平档案。
 * 保留我手动写入的行（AI 漏掉时补回）；AI 说无变化或没有返回档案时不更新，返回 null。
 */
export async function updateProfileFromTurn(params: {
  complete: CompleteFn;
  signal?: AbortSignal;
  taskType: IeltsTaskType;
  essayLabel: string;
  userText: string;
  assistantText: string;
  scoreLine: string | null;
  today: string;
}): Promise<IeltsProfileVersion | null> {
  const latest = await repo.getLatestProfile();
  const raw = await params.complete(
    buildProfileUpdateMessages({
      profile: latest?.content ?? "",
      targetBand: latest?.targetBand ?? null,
      userLines: latest?.userLines ?? [],
      taskType: params.taskType,
      essayLabel: params.essayLabel,
      userText: params.userText,
      assistantText: params.assistantText,
      scoreLine: params.scoreLine,
      today: params.today,
    }),
    params.signal,
  );
  if (params.signal?.aborted) return null;
  const update = parseProfileUpdate(raw);
  if (!update.profile) return null;
  // 等 AI 回复期间我可能手动改过档案：以最新一版的手动行为准
  const current = await repo.getLatestProfile();
  const userLines = current?.userLines ?? [];
  const ensured = ensureUserLines(update.profile, userLines);
  if (ensured.content === (current?.content ?? "").trim()) return null;
  return repo.insertProfileVersion({
    content: ensured.content,
    targetBand: current?.targetBand ?? null,
    userLines,
    editedByUser: current?.editedByUser ?? false,
    reason: "auto",
    summary: shortSummary(update.summary),
  });
}
