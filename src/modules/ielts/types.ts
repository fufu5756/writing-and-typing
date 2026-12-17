import type { ChatMessageStatus } from "../../shared/components/AiChatWindow/chatSession";

export type IeltsTaskType = "task1" | "task2";

export interface IeltsEssay {
  id: string;
  taskType: IeltsTaskType;
  /** 空字符串表示没有单独起名，列表里显示题目摘要 */
  title: string;
  topic: string;
  content: string;
  wordCount: number;
  /** 最近一次 AI 批改（快捷按钮）完成的时间 */
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** 请 AI 批改时保存的作文正文（§7.3「修改前后对比」） */
export interface IeltsEssayVersion {
  id: string;
  essayId: string;
  topic: string;
  content: string;
  wordCount: number;
  /** 发出请求的快捷按钮 id，例如 review、grammar */
  action: string;
  createdAt: string;
}

/** 批改后另写的一份重写稿（§17）。原稿仍是作文自己的正文。 */
export interface IeltsEssayRewrite {
  essayId: string;
  content: string;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

/** 列表用：不带正文 */
export type IeltsEssaySummary = Omit<IeltsEssay, "content">;

/** 快捷按钮（§7.3） */
export type IeltsAction = "review" | "grammar" | "vocabulary" | "rewrite" | "score";

export interface IeltsChatRecord {
  id: string;
  essayId: string;
  role: "user" | "assistant";
  content: string;
  status: ChatMessageStatus;
  action: string | null;
  provider: string | null;
  model: string | null;
  archived: boolean;
  createdAt: string;
}

export interface IeltsChatImageRecord {
  id: string;
  essayId: string;
  messageId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  position: number;
  createdAt: string;
}

export interface IeltsEssayMemory {
  id: string;
  essayId: string;
  version: number;
  content: string;
  createdAt: string;
}

export type ProfileReason = "auto" | "manual" | "remember" | "restore" | "undo";

export interface IeltsProfileVersion {
  id: string;
  version: number;
  content: string;
  targetBand: number | null;
  /** 我手动写的行；AI 更新时必须保留 */
  userLines: string[];
  editedByUser: boolean;
  reason: ProfileReason;
  /** AI 更新时的一句话说明，例如「冠词错误累计 12 次」 */
  summary: string;
  createdAt: string;
}

export interface BandScores {
  overall: number;
  taskResponse: number | null;
  coherenceCohesion: number | null;
  lexicalResource: number | null;
  grammaticalRange: number | null;
}

export interface IeltsScoreRecord extends BandScores {
  id: string;
  essayId: string | null;
  essayLabel: string;
  messageId: string | null;
  taskType: IeltsTaskType;
  essayDeleted: boolean;
  /** 重写稿的评分。主趋势默认不画，分数表里标「重写版」 */
  isRewrite: boolean;
  createdAt: string;
}
