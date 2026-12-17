/**
 * 小说区集中常量（计划书 §12.3：不写魔法数字）。
 */
import { COLOR_NOVEL_EDITOR_BG, COLOR_NOVEL_EDITOR_FG } from "../../shared/constants";

/** §5.4：停止输入约 1 秒后自动保存 */
export const AUTOSAVE_DELAY_MS = 1_000;

/** §16.2.2：编辑中每 5 分钟（内容有变化时）自动快照 */
export const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60_000;

/** §16.2.2：每章保留最近 50 个快照，手动快照不自动删除 */
export const REVISION_LIMIT_PER_CHAPTER = 50;

/** §16.4：标题为空时的默认名 */
export const DEFAULT_NOVEL_TITLE = "未命名小说";
export const DEFAULT_CHAPTER_TITLE = "未命名章节";

/** §16.4：封面超过 10MB 时提示并压缩；统一缩放到此尺寸以内避免卡顿 */
export const COVER_LARGE_FILE_BYTES = 10 * 1024 * 1024;
export const COVER_MAX_EDGE_PX = 1200;
export const COVER_JPEG_QUALITY = 0.85;
export const COVER_ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** §5.1：默认占位封面的柔和底色 */
export const PLACEHOLDER_COVER_COLORS = [
  "#8FB9A8",
  "#B5A1C9",
  "#E0B48A",
  "#9DB4D3",
  "#C9A1A1",
  "#A8B88F",
  "#D3B59D",
  "#8FA9B9",
] as const;

/** 全书查找结果中匹配处前后展示的字数 */
export const BOOK_SEARCH_CONTEXT_CHARS = 24;

/** §5.4：编辑器背景（护眼绿为默认） */
export const EDITOR_THEMES = {
  "eye-care": {
    label: "护眼绿",
    background: COLOR_NOVEL_EDITOR_BG,
    foreground: COLOR_NOVEL_EDITOR_FG,
  },
  cream: { label: "米黄", background: "#F5EFDC", foreground: COLOR_NOVEL_EDITOR_FG },
  gray: { label: "浅灰", background: "#E8E8E8", foreground: COLOR_NOVEL_EDITOR_FG },
  night: { label: "夜间", background: "#1E1E1E", foreground: "#D8D8D8" },
} as const;

export type EditorThemeId = keyof typeof EDITOR_THEMES;

export const EDITOR_FONTS = {
  system: {
    label: "系统默认",
    family: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  },
  song: {
    label: "宋体",
    family: '"Songti SC", "SimSun", "Noto Serif SC", "Source Han Serif SC", serif',
  },
  kai: { label: "楷体", family: '"Kaiti SC", "KaiTi", "STKaiti", "AR PL UKai CN", serif' },
} as const;

export type EditorFontId = keyof typeof EDITOR_FONTS;

/** §5.4：字号 14–28px，行距约 1.8，正文最大宽度 800px */
export const EDITOR_FONT_SIZE_MIN = 14;
export const EDITOR_FONT_SIZE_MAX = 28;
export const EDITOR_FONT_SIZE_DEFAULT = 18;
export const EDITOR_LINE_HEIGHT = 1.8;
export const EDITOR_MAX_WIDTH_PX = 800;
/** §5.4：段首空两格，只用 CSS text-indent，不改正文 */
export const EDITOR_FIRST_LINE_INDENT = "2em";

/** §5.2：人物字段（信息抽屉与 AI 上下文共用同一份字段名） */
export const CHARACTER_FIELD_LABELS = {
  name: "姓名",
  role: "身份 / 角色",
  appearance: "外貌",
  personality: "性格",
  background: "背景故事",
  relationships: "与其他人物的关系",
  notes: "备注",
} as const;

/** §5.5.2：AI 可见范围，默认全部小说（§16.1） */
export type NovelAiScope = "all" | "current";
export const DEFAULT_NOVEL_AI_SCOPE: NovelAiScope = "all";

/** 关闭软件前的顺序：先保存正文和资料，保存成功后再停止 AI 并写入已生成的部分 */
export const CLOSE_ORDER_SAVE_CONTENT = 0;
export const CLOSE_ORDER_STOP_AI = 10;

/** §5.5.3：压缩时保留最近几轮对话不归档 */
export const COMPACT_KEEP_RECENT_ROUNDS = 4;
/** §5.5.3：最近对话超过这么多轮就压缩 */
export const COMPACT_MAX_ROUNDS = 20;
/** 可压缩的旧对话太少时不值得压缩 */
export const COMPACT_MIN_OLD_TOKENS = 2000;
/** 章节停止编辑多久后才在后台生成摘要 */
export const SUMMARY_IDLE_MS = 2 * 60_000;
/** 回查旧对话最多附带几段 */
export const RECALL_MAX_SNIPPETS = 5;
