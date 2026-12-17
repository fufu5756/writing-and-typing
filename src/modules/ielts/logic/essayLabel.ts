import type { IeltsEssay } from "../types";

/** 列表、分数记录里显示的作文名：有标题用标题，否则用题目摘要 */
export function essayLabel(essay: Pick<IeltsEssay, "title" | "topic">, maxChars = 40): string {
  const title = essay.title.trim();
  if (title) return title;
  const topic = essay.topic.trim().replace(/\s+/g, " ");
  if (!topic) return "未命名作文";
  return topic.length > maxChars ? `${topic.slice(0, maxChars)}…` : topic;
}
