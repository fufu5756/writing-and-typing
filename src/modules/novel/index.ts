/**
 * 小说区对外接口：只给应用层（路由、模块注册表）使用，其它模块不得引用。
 */
import { countNovels } from "./logic/novelService";
import { purgeExpiredRecycleEntries } from "./logic/recycleService";
import "./novel.css";

export { BookshelfPage } from "./pages/BookshelfPage";
export { WorkbenchPage } from "./pages/WorkbenchPage";
export { NovelModuleLayout } from "./pages/NovelModuleLayout";

export async function getNovelStatLabel(): Promise<string> {
  return `小说 ${await countNovels()} 本`;
}

/** 启动时清理回收站中超过 30 天的条目 */
export async function onNovelModuleStartup(): Promise<void> {
  await purgeExpiredRecycleEntries();
}

/** 启动时写回上次没保存的内容（§16.2.7） */
export { restoreNovelEntry } from "./logic/crashRecovery";

/** 导入备份时本模块的表怎么合并（§16.2.5） */
export { novelImportSpec } from "./logic/importSpec";

/** 首页「继续上次写作」 */
export { describeNovelResume } from "./logic/resume";
