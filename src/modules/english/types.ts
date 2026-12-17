export interface TypingPreset {
  id: string;
  name: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** 一次测试的统计结果（§6.1.6） */
export interface TypingMetrics {
  charCount: number;
  correctCount: number;
  errorCount: number;
  /** 用时为 0 时无法计算速度，为 null */
  wpm: number | null;
  netWpm: number | null;
  /** 百分比，0–100 */
  accuracy: number;
  backspaceCount: number;
  durationMs: number;
}

/**
 * 测试中打错的一次字符（含之后被 Backspace 删掉重打的），按发生顺序记录。
 * 错键统计（结果弹窗、历史页）由这份记录算出（§6.1.9）。
 */
export interface TypingErrorEvent {
  /** 在预设内容中的位置（从 0 开始） */
  position: number;
  expected: string;
  typed: string;
  /** 距敲下第一个字符的毫秒数 */
  offsetMs: number;
}

export interface TypingTestResult extends TypingMetrics {
  id: string;
  presetId: string | null;
  contentSnapshot: string;
  /** 逐次打错的记录；阶段 6 之前保存的测试没有记录，为 null */
  errorLog: TypingErrorEvent[] | null;
  createdAt: string;
}

/** 预设文本中每个位置的状态（§6.1.2） */
export type CharStatus = "correct" | "error" | "current" | "pending";

export interface TypingPrefs {
  /** 测试页顶部显示用时 */
  showTimer: boolean;
  /** 测试中显示实时 WPM；§6.1.2 建议默认不显示 */
  showLiveWpm: boolean;
}

/** 横线本的一页（§6.2、§9 FreePracticePage） */
export interface FreePracticePage {
  id: string;
  notebookId: string;
  pageNumber: number;
  content: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** 横线本字体：两种打包在本地的手写体（开源字体，不依赖网络）和等宽字体（§6.2） */
export type PaperFont = "patrick" | "caveat" | "mono";
export type PaperSize = "small" | "medium" | "large";

export interface FreePracticePrefs {
  font: PaperFont;
  size: PaperSize;
  /** 上次看的那一页，下次打开回到这里 */
  lastPageId: string | null;
}
