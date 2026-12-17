import {
  isRecoveryStale,
  type RecoveryEntry,
  type RecoveryOutcome,
  type RecoveryTarget,
} from "../../../shared/recovery/recoveryJournal";
import { getChapterContent, getChapterMeta } from "../data/chapterRepository";
import { getNovel } from "../data/novelRepository";
import { saveChapterContent } from "./chapterService";
import { createSnapshot } from "./revisionService";

const CHAPTER_KIND = "chapter";

export function chapterRecoveryTarget(chapterId: string): RecoveryTarget {
  return {
    key: `novel-chapter-${chapterId}`,
    module: "novel",
    kind: CHAPTER_KIND,
    targetId: chapterId,
  };
}

/**
 * 启动时写回上次没保存的章节正文（§16.2.7）。写回前先把数据库里的版本存为「恢复前」快照，
 * 万一恢复的不是想要的，可以在「版本历史」里找回。章节已彻底删除、或数据库已是最新时跳过。
 */
export async function restoreNovelEntry(entry: RecoveryEntry): Promise<RecoveryOutcome> {
  if (entry.kind !== CHAPTER_KIND) return { status: "skipped" };
  const meta = await getChapterMeta(entry.targetId, true);
  if (!meta) return { status: "skipped" };
  const current = (await getChapterContent(entry.targetId)) ?? "";
  if (isRecoveryStale(entry, current, meta.updatedAt)) return { status: "skipped" };
  if (current) await createSnapshot(entry.targetId, current, "before_restore");
  await saveChapterContent(meta.novelId, entry.targetId, entry.content);
  const novel = await getNovel(meta.novelId, true);
  return { status: "restored", label: `《${novel?.title ?? "小说"}》${meta.title}` };
}
