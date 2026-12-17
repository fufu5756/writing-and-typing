import { REVISION_LIMIT_PER_CHAPTER } from "../constants";
import type { ChapterRevisionMeta } from "../types";

/**
 * §16.2.2：每章最多保留 50 个快照；超出时删除最旧的非手动快照，手动快照永不自动删除。
 * 返回需要删除的快照 id。
 */
export function selectRevisionsToPrune(
  revisions: ChapterRevisionMeta[],
  limit: number = REVISION_LIMIT_PER_CHAPTER,
): string[] {
  let excess = revisions.length - limit;
  if (excess <= 0) return [];
  const oldestFirst = [...revisions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const toDelete: string[] = [];
  for (const revision of oldestFirst) {
    if (excess <= 0) break;
    if (revision.reason === "manual") continue;
    toDelete.push(revision.id);
    excess -= 1;
  }
  return toDelete;
}

export const REVISION_REASON_LABELS: Record<ChapterRevisionMeta["reason"], string> = {
  auto: "自动快照",
  before_replace: "全书替换前",
  before_delete: "删除章节前",
  before_restore: "恢复版本前",
  manual: "手动保存",
  before_ai_insert: "插入 AI 内容前",
};
