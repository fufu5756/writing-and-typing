import { loadLastWriting, type ResumeEntry } from "../shared/resume/lastWriting";
import { APP_MODULES } from "./modules";

/** 首页「继续上次写作」：没有记录、模块不认识或目标已删除时返回 null */
export async function loadResumeEntry(): Promise<ResumeEntry | null> {
  const record = await loadLastWriting();
  if (!record) return null;
  const mod = APP_MODULES.find((m) => m.id === record.module);
  if (!mod?.describeResume) return null;
  return mod.describeResume(record);
}
