/**
 * 雅思作文区对外接口：只给应用层（路由、模块注册表）使用，其它模块不得引用。
 */
import { countEssays, purgeExpiredEssays } from "./logic/essayService";
import "./ielts.css";

export { IeltsHomePage } from "./pages/IeltsHomePage";
export { IeltsEssayPage } from "./pages/IeltsEssayPage";
export { IeltsLevelPage } from "./pages/IeltsLevelPage";
export { IeltsPhrasePage } from "./pages/IeltsPhrasePage";

export async function getIeltsStatLabel(): Promise<string> {
  return `作文 ${await countEssays()} 篇`;
}

/** 启动时清理「最近删除」里超过 30 天的作文（分数记录保留） */
export async function onIeltsModuleStartup(): Promise<void> {
  await purgeExpiredEssays();
}

/** 启动时写回上次没保存的内容（§16.2.7） */
export { restoreIeltsEntry } from "./logic/crashRecovery";

/** 导入备份时本模块的表怎么合并（§16.2.5） */
export { ieltsImportSpec } from "./logic/importSpec";

/** 首页「继续上次写作」 */
export { describeIeltsResume } from "./logic/resume";
