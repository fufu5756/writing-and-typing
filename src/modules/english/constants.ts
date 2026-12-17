/** 英文打字区常量（计划书 §6.1、§12.3：不写魔法数字） */

/** WPM、净速度、准确率保留 1 位小数（§6.1.6） */
export const TYPING_RESULT_DECIMALS = 1;

/** 历史列表与结果里显示的预设内容摘要长度（§6.1.8） */
export const PRESET_SUMMARY_LENGTH = 48;

/** 模板名称最长字数 */
export const PRESET_NAME_MAX_LENGTH = 40;

/** 未命名模板的默认名 */
export const DEFAULT_PRESET_NAME = "未命名模板";

/** 趋势图最多显示最近多少次测试 */
export const TREND_CHART_MAX_POINTS = 30;

/** 预设内容检查里每类问题最多列出几个不同字符 */
export const PRESET_ISSUE_SAMPLE_LIMIT = 8;

/** 测试页顶部用时的刷新间隔 */
export const TIMER_TICK_MS = 200;

/** 设置页草稿停止输入后多久保存（与 §16.2.1 一致约 1 秒） */
export const DRAFT_SAVE_DELAY_MS = 1_000;

/** 换行字符在两侧区域的显示标记 */
export const NEWLINE_MARKER = "↵";

/** 横线本：停止输入多久保存（§16.2.1 约 1 秒）、保存失败后多久重试 */
export const FREE_PRACTICE_SAVE_DELAY_MS = 1_000;
export const FREE_PRACTICE_RETRY_MS = 3_000;
/** 异常退出恢复记录里横线本页的 kind（§16.2.7） */
export const FREE_PRACTICE_RECOVERY_KIND = "page";

/** 横线本目前只有一本；表里的 notebook_id 为以后的多本预留 */
export const DEFAULT_NOTEBOOK_ID = "default";

/** 横线的粗细（px） */
export const RULE_THICKNESS_PX = 1;

/** 横线本正文上方留空几行（像本子的页眉区），下方至少留几行空白可继续写 */
export const PAPER_TOP_BLANK_LINES = 1;
export const PAPER_BOTTOM_BLANK_LINES = 3;

/** 「最近删除」里每页显示的内容预览长度 */
export const PAGE_PREVIEW_LENGTH = 40;
