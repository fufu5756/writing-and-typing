import type { LastWriting, ResumeEntry } from "../../../shared/resume/lastWriting";
import { TASK_LABELS } from "../constants";
import { getEssay } from "../data/essayRepository";
import { essayLabel } from "./essayLabel";

/** 首页「继续上次写作」：作文在回收站里就不显示入口 */
export async function describeIeltsResume(record: LastWriting): Promise<ResumeEntry | null> {
  const essay = await getEssay(record.targetId);
  if (!essay || essay.deletedAt) return null;
  return {
    title: essayLabel(essay),
    detail: `雅思 ${TASK_LABELS[essay.taskType]}`,
    path: `/ielts/essays/${essay.id}?resume=1`,
  };
}
