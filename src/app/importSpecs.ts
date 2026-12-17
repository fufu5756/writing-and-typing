import type { ModuleImportSpec } from "../shared/backup/importMerge";
import { APP_MODULES } from "./modules";

/** 导入备份时各模块的合并规则，按模块注册顺序 */
export const IMPORT_SPECS: ModuleImportSpec[] = APP_MODULES.map((mod) => mod.importSpec);
