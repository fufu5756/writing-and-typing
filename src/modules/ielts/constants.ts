/** 雅思区常量（计划书 §7、§12.3） */
import { IELTS_TASK1_MIN_WORDS, IELTS_TASK2_MIN_WORDS } from "../../shared/constants";
import type { IeltsTaskType } from "./types";

/** 关闭软件时：先保存作文（0），再停止 AI 并写入已生成的部分 */
export const CLOSE_ORDER_SAVE_ESSAY = 0;
export const CLOSE_ORDER_STOP_AI = 10;

/** 异常退出恢复记录里作文正文 / 题目的 kind（§16.2.7） */
export const ESSAY_RECOVERY_CONTENT = "content";
export const ESSAY_RECOVERY_TOPIC = "topic";
export const ESSAY_RECOVERY_REWRITE = "rewrite";

export const TASK_LABELS: Record<IeltsTaskType, string> = {
  task1: "Task 1",
  task2: "Task 2",
};

export const MIN_WORDS: Record<IeltsTaskType, number> = {
  task1: IELTS_TASK1_MIN_WORDS,
  task2: IELTS_TASK2_MIN_WORDS,
};

/** §7.2 可选计时器：模拟考试时间（分钟） */
export const EXAM_MINUTES: Record<IeltsTaskType, number> = {
  task1: 20,
  task2: 40,
};

/** §16.2.1：停止输入约 1 秒保存；失败后重试间隔 */
export const ESSAY_AUTOSAVE_DELAY_MS = 1_000;
export const ESSAY_AUTOSAVE_RETRY_MS = 3_000;

/** §7.2：英文正文字号可调 */
export const ESSAY_FONT_SIZES = [15, 16, 17, 18, 20, 22, 24] as const;
export const DEFAULT_ESSAY_FONT_SIZE = 18;

/** 列表里没有标题时显示的题目摘要长度 */
export const TOPIC_SUMMARY_CHARS = 60;

/** §7.5 第 7 条：每次请求带最近几次分数记录 */
export const RECENT_SCORES_IN_CONTEXT = 10;

/** §7.3 附加图片：长边超过此值先缩小，再按 JPEG 质量压缩 */
export const IMAGE_MAX_EDGE_PX = 1600;
export const IMAGE_JPEG_QUALITY = 0.85;
/** 原图超过此大小直接拒绝（压缩前），避免读入时卡顿 */
export const IMAGE_MAX_SOURCE_BYTES = 25 * 1024 * 1024;
export const IMAGES_PER_MESSAGE = 4;

/** 单篇对话压缩（§7.3 与小说区同样的机制）：超过 N 轮或请求超过上限 × 阈值时，保留最近几轮原文 */
export const COMPACT_MAX_ROUNDS = 12;
export const COMPACT_KEEP_RECENT_ROUNDS = 3;
export const COMPACT_MIN_OLD_TOKENS = 1_500;

/** 水平档案提示里显示的摘要最多字数 */
export const PROFILE_SUMMARY_MAX_CHARS = 60;
/** 「记住这条」写入档案的最多字数 */
export const REMEMBER_MAX_CHARS = 300;

/** 分数：0–9，以 0.5 为单位 */
export const BAND_MIN = 0;
export const BAND_MAX = 9;
export const BAND_STEP = 0.5;
