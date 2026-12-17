import { getEssay } from "../data/essayRepository";
import * as versionRepo from "../data/essayVersionRepository";
import type { IeltsEssayVersion } from "../types";
import { isRewriteAction, quickActionOf } from "./aiPrompt";
import { countEnglishWords } from "./wordCount";

/**
 * 修改前后对比（计划书 §7.3）：每次点快捷按钮请 AI 批改时，保存当时发给 AI 的题目和正文。
 * 和上一个版本完全相同（没改过就再问一次、请求失败后重试）时不重复保存。
 */
export async function saveReviewVersion(
  essayId: string,
  action: string | undefined,
): Promise<IeltsEssayVersion | null> {
  // 重写稿的批改不记进原稿的「修改前后对比」，免得把重写稿当成原稿的下一版
  if (!action || isRewriteAction(action) || !quickActionOf(action)) return null;
  const essay = await getEssay(essayId);
  if (!essay || !essay.content.trim()) return null;
  const [latest] = await versionRepo.listVersionsOfEssay(essayId);
  if (latest && latest.content === essay.content && latest.topic === essay.topic) return null;
  return versionRepo.insertVersion({
    essayId,
    topic: essay.topic,
    content: essay.content,
    wordCount: countEnglishWords(essay.content),
    action,
  });
}

export function listEssayVersions(essayId: string): Promise<IeltsEssayVersion[]> {
  return versionRepo.listVersionsOfEssay(essayId);
}

export function actionLabel(action: string): string {
  return quickActionOf(action)?.label ?? action;
}

export type DiffOp = { type: "same" | "del" | "ins"; text: string };

/** 单词、空白、标点各算一个片段；比较时连空白一起比，换段也能标出来 */
export function tokenizeForDiff(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu) ?? [];
}

/** 超过这个规模（旧片段数 × 新片段数）改按段落比较，避免长文卡住界面 */
export const WORD_DIFF_MAX_CELLS = 4_000_000;

function lcsDiff(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  const push = (type: DiffOp["type"], text: string) => {
    const last = ops[ops.length - 1];
    if (last?.type === type) last.text += text;
    else ops.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("same", a[i]!);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      push("del", a[i]!);
      i += 1;
    } else {
      push("ins", b[j]!);
      j += 1;
    }
  }
  while (i < n) push("del", a[i++]!);
  while (j < m) push("ins", b[j++]!);
  return ops;
}

/** 两处改动之间只隔着空白时并成一处，每处改动显示为「删掉的一串」和「新写的一串」 */
function groupChanges(ops: DiffOp[]): DiffOp[] {
  const result: DiffOp[] = [];
  let removed = "";
  let added = "";
  const flush = () => {
    if (removed) result.push({ type: "del", text: removed });
    if (added) result.push({ type: "ins", text: added });
    removed = "";
    added = "";
  };
  ops.forEach((op, index) => {
    if (op.type === "del") removed += op.text;
    else if (op.type === "ins") added += op.text;
    else if ((removed || added) && !op.text.trim() && ops[index + 1]) {
      removed += op.text;
      added += op.text;
    } else {
      flush();
      const last = result[result.length - 1];
      if (last?.type === "same") last.text += op.text;
      else result.push({ ...op });
    }
  });
  flush();
  return result;
}

/** 按单词比较两版正文；太长时按段落比较 */
export function diffEssays(before: string, after: string): DiffOp[] {
  let a = tokenizeForDiff(before);
  let b = tokenizeForDiff(after);
  if (a.length * b.length > WORD_DIFF_MAX_CELLS) {
    a = before.split(/(?<=\n)/);
    b = after.split(/(?<=\n)/);
  }
  return groupChanges(lcsDiff(a, b));
}

/** 「删掉的一串」紧跟「新写的一串」算一处改动；只含空白差异的片段不算，免得满屏标记 */
export function countChanges(ops: DiffOp[]): number {
  return ops.filter((op, index) => {
    if (op.type === "same" || op.text.trim() === "") return false;
    const previous = ops[index - 1];
    return !(op.type === "ins" && previous?.type === "del" && previous.text.trim() !== "");
  }).length;
}
