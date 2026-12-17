import {
  isRecoveryStale,
  type RecoveryEntry,
  type RecoveryOutcome,
} from "../../../shared/recovery/recoveryJournal";
import { ESSAY_RECOVERY_CONTENT, ESSAY_RECOVERY_REWRITE, ESSAY_RECOVERY_TOPIC } from "../constants";
import { getRewrite, saveRewriteContent } from "../data/rewriteRepository";
import { getEssay } from "../data/essayRepository";
import { essayLabel } from "./essayLabel";
import { saveEssayContent, updateEssayTopic } from "./essayService";

/** 启动时写回上次没保存的作文正文或题目（§16.2.7）；作文已彻底删除或数据库已是最新时跳过 */
export async function restoreIeltsEntry(entry: RecoveryEntry): Promise<RecoveryOutcome> {
  const essay = await getEssay(entry.targetId);
  if (!essay) return { status: "skipped" };
  if (entry.kind === ESSAY_RECOVERY_CONTENT) {
    if (isRecoveryStale(entry, essay.content, essay.updatedAt)) return { status: "skipped" };
    await saveEssayContent(essay.id, entry.content);
    return { status: "restored", label: `雅思作文「${essayLabel(essay)}」正文` };
  }
  if (entry.kind === ESSAY_RECOVERY_TOPIC) {
    if (isRecoveryStale(entry, essay.topic, essay.updatedAt)) return { status: "skipped" };
    await updateEssayTopic(essay.id, entry.content);
    return { status: "restored", label: `雅思作文「${essayLabel(essay)}」题目` };
  }
  if (entry.kind === ESSAY_RECOVERY_REWRITE) {
    const rewrite = await getRewrite(essay.id);
    if (rewrite && isRecoveryStale(entry, rewrite.content, rewrite.updatedAt)) {
      return { status: "skipped" };
    }
    await saveRewriteContent(essay.id, entry.content);
    return { status: "restored", label: `雅思作文「${essayLabel(essay)}」重写稿` };
  }
  return { status: "skipped" };
}
