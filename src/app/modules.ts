/**
 * 模块注册表（计划书 §12.2）。
 * 首页功能卡片来自本文件；新增第四个功能只需新建模块目录并在此登记。
 */
import {
  englishImportSpec,
  getEnglishStatLabel,
  onEnglishModuleStartup,
  restoreEnglishEntry,
} from "../modules/english";
import {
  describeIeltsResume,
  getIeltsStatLabel,
  ieltsImportSpec,
  onIeltsModuleStartup,
  restoreIeltsEntry,
} from "../modules/ielts";
import {
  describeNovelResume,
  getNovelStatLabel,
  novelImportSpec,
  onNovelModuleStartup,
  restoreNovelEntry,
} from "../modules/novel";
import type { ModuleImportSpec } from "../shared/backup/importMerge";
import type { RecoveryHandler } from "../shared/recovery/recoveryJournal";
import type { ResumeResolver } from "../shared/resume/lastWriting";

export interface AppModuleDefinition {
  id: "novel" | "english" | "ielts";
  name: string;
  subtitle: string;
  path: string;
  /** 首页卡片简介 */
  description: string;
  /** 首页卡片上的统计文案 */
  getStatLabel: () => Promise<string>;
  /** 应用启动、数据库就绪后在后台执行（如清理过期回收站）；失败不影响启动 */
  onStartup?: () => Promise<void>;
  /** 启动时写回本模块上次没保存的内容（异常退出恢复，§16.2.7） */
  recoverUnsaved?: RecoveryHandler;
  /** 导入备份时本模块的表怎么合并；新增的表必须登记在这里，否则导入时会丢失（§16.2.5） */
  importSpec: ModuleImportSpec;
  /** 首页「继续上次写作」：把本模块记下的位置解析成入口（§4）；没有写作内容的模块不填 */
  describeResume?: ResumeResolver;
}

export const APP_MODULES: AppModuleDefinition[] = [
  {
    id: "novel",
    name: "中文写作",
    subtitle: "小说创作",
    path: "/novel",
    description: "管理小说、章节与设定，内置可开关的 AI 写作助手。",
    getStatLabel: getNovelStatLabel,
    onStartup: onNovelModuleStartup,
    recoverUnsaved: restoreNovelEntry,
    importSpec: novelImportSpec,
    describeResume: describeNovelResume,
  },
  {
    id: "english",
    name: "英文打字",
    subtitle: "速度练习",
    path: "/english",
    description: "自定义文本测速与横线本自由练习。",
    getStatLabel: getEnglishStatLabel,
    onStartup: onEnglishModuleStartup,
    recoverUnsaved: restoreEnglishEntry,
    importSpec: englishImportSpec,
  },
  {
    id: "ielts",
    name: "雅思作文",
    subtitle: "纠错辅导",
    path: "/ielts",
    description: "写作文，AI 按四项标准批改，并记住你的水平和常犯错误。",
    getStatLabel: getIeltsStatLabel,
    onStartup: onIeltsModuleStartup,
    recoverUnsaved: restoreIeltsEntry,
    importSpec: ieltsImportSpec,
    describeResume: describeIeltsResume,
  },
];
