/**
 * 英文打字区对外接口：只给应用层（路由、模块注册表）使用，其它模块不得引用。
 */
import "@fontsource/caveat/400.css";
import "@fontsource/patrick-hand/400.css";
import { purgeExpiredPages } from "./logic/freePracticeService";
import { getEnglishStatLabel, purgeExpiredPresets } from "./logic/typingService";
import "./english.css";
import "./free-practice.css";

export { EnglishHomePage } from "./pages/EnglishHomePage";
export { FreePracticePage } from "./pages/FreePracticePage";
export { TypingSetupPage } from "./pages/TypingSetupPage";
export { TypingTestPage } from "./pages/TypingTestPage";
export { TypingHistoryPage } from "./pages/TypingHistoryPage";

export { getEnglishStatLabel };

/** 启动时清理「最近删除」里超过 30 天的模板和横线本页 */
export async function onEnglishModuleStartup(): Promise<void> {
  await purgeExpiredPresets();
  await purgeExpiredPages();
}

/** 启动时写回上次没保存的内容（§16.2.7） */
export { restoreEnglishEntry } from "./logic/crashRecovery";

/** 导入备份时本模块的表怎么合并（§16.2.5） */
export { englishImportSpec } from "./logic/importSpec";
