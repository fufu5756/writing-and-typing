import {
  isRecoveryStale,
  type RecoveryEntry,
  type RecoveryOutcome,
} from "../../../shared/recovery/recoveryJournal";
import { FREE_PRACTICE_RECOVERY_KIND } from "../constants";
import { getPageRow, updatePageContentRow } from "../data/freePracticeRepository";

/** 启动时写回上次没保存的横线本内容（§16.2.7）；页面已彻底删除或数据库已是最新时跳过 */
export async function restoreEnglishEntry(entry: RecoveryEntry): Promise<RecoveryOutcome> {
  if (entry.kind !== FREE_PRACTICE_RECOVERY_KIND) return { status: "skipped" };
  const page = await getPageRow(entry.targetId);
  if (!page || isRecoveryStale(entry, page.content, page.updatedAt)) return { status: "skipped" };
  await updatePageContentRow(page.id, entry.content);
  return { status: "restored", label: `横线本第 ${page.pageNumber} 页` };
}
