/**
 * 集中常量（计划书 12.3）：颜色、阈值、字数规则等，禁止散落魔法数字。
 */

/** 计划书 §10：全局暖白背景 */
export const COLOR_APP_BG = "#FAF8F3";

/** 计划书 §10：主色（低饱和墨绿） */
export const COLOR_PRIMARY = "#3E6B5A";

/** 计划书 §5.4 / §10：小说编辑器默认护眼豆沙绿 */
export const COLOR_NOVEL_EDITOR_BG = "#C7EDCC";

/** 计划书 §5.4：正文深灰 */
export const COLOR_NOVEL_EDITOR_FG = "#2B2B2B";

/** 计划书 §10：错误字符 */
export const COLOR_ERROR = "#D64545";

/** 计划书 §16.1：压缩阈值默认 60% */
export const DEFAULT_COMPACT_THRESHOLD = 0.6;

/** 计划书 §8.1 / §16.1：未预置模型的上下文上限保守估计 */
export const DEFAULT_MODEL_CONTEXT_LIMIT = 64_000;

/** 计划书 §16.3：大请求确认阈值（token） */
export const DEFAULT_LARGE_REQUEST_TOKEN_CONFIRM = 100_000;

/** 计划书 §16.1：光标前/后原文长度 */
export const CURSOR_CONTEXT_BEFORE = 800;
export const CURSOR_CONTEXT_AFTER = 300;

/** 计划书 §6.1.6：5 字符 = 1 word */
export const WPM_CHARS_PER_WORD = 5;

/** 计划书 §7.2：雅思最低词数 */
export const IELTS_TASK1_MIN_WORDS = 150;
export const IELTS_TASK2_MIN_WORDS = 250;

/** 计划书 §5.5.1：AI 小窗口默认尺寸 */
export const AI_WINDOW_DEFAULT_WIDTH = 380;
export const AI_WINDOW_DEFAULT_HEIGHT = 520;
export const AI_WINDOW_MIN_WIDTH = 300;
export const AI_WINDOW_MIN_HEIGHT = 360;
/** 小窗口默认离窗口右下角的距离 */
export const AI_WINDOW_DEFAULT_OFFSET = 24;
/** 拖动 / 改大小时，小窗口至少保留在可视区域内的边距 */
export const AI_WINDOW_EDGE_MARGIN = 8;
/** 消息列表离底部不足此距离时，新内容到达自动滚到底 */
export const AI_WINDOW_AUTOSCROLL_SLACK_PX = 80;

/** 计划书 §16.3：无新内容超时（毫秒）——按无响应而非总时长 */
export const AI_IDLE_TIMEOUT_MS = 60_000;

/** 一张图片在请求里大约占的 token（各家按分辨率计费，这里取压缩后图片的保守估计） */
export const AI_IMAGE_TOKEN_ESTIMATE = 1_000;

/** 计划书 §16.2：回收站保留天数 */
export const RECYCLE_BIN_RETENTION_DAYS = 30;

/** 应用显示名（首页标题，后续可在设置中改） */
export const DEFAULT_APP_TITLE = "墨墨敲敲";

/** 改名前的默认首页标题。载入设置时若仍是这一整串，按旧产品名换成当前默认名 */
export const LEGACY_DEFAULT_APP_TITLE = "我的打字空间";

/** 计划书 §8.1：各服务商默认接口地址 */
export const DEFAULT_PROVIDER_BASE_URLS = {
  deepseek: "https://api.deepseek.com",
  grok: "https://api.x.ai/v1",
  gemini: "https://generativelanguage.googleapis.com",
} as const;

/** 常见模型上下文上限预置（可在设置中覆盖） */
export const PRESET_MODEL_CONTEXT_LIMITS: Record<string, number> = {
  "deepseek-chat": 64_000,
  "deepseek-reasoner": 64_000,
  "grok-3": 131_072,
  "grok-3-mini": 131_072,
  "gemini-2.0-flash": 1_000_000,
  "gemini-1.5-pro": 1_000_000,
  "gemini-1.5-flash": 1_000_000,
};

export const DEFAULT_PROVIDER_MODELS = {
  deepseek: "deepseek-chat",
  grok: "grok-3-mini",
  gemini: "gemini-2.0-flash",
} as const;

/** 与 package.json、Cargo.toml、tauri.conf.json 的版本号保持一致；写进备份名和备份清单 */
export const APP_VERSION = "0.10.0";

/** 计划书 §16.2.4：保留最近 7 份每日备份和最近 4 份每周备份 */
export const BACKUP_KEEP_DAILY = 7;
export const BACKUP_KEEP_WEEKLY = 4;
