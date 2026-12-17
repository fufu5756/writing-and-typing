/** 小说区领域类型（计划书 §9） */

export interface Novel {
  id: string;
  title: string;
  coverFile: string | null;
  synopsis: string;
  createdAt: string;
  updatedAt: string;
}

export interface NovelSummary extends Novel {
  totalWords: number;
  chapterCount: number;
}

export interface NovelCharacter {
  id: string;
  novelId: string;
  name: string;
  role: string;
  appearance: string;
  personality: string;
  background: string;
  relationships: string;
  notes: string;
  sortOrder: number;
}

export type CharacterFields = Omit<NovelCharacter, "id" | "novelId" | "sortOrder">;

export interface NovelSettingEntry {
  id: string;
  novelId: string;
  name: string;
  content: string;
  sortOrder: number;
}

export type SettingEntryFields = Pick<NovelSettingEntry, "name" | "content">;

/** 目录中的章节（不含正文，章节正文按需加载，§11 性能） */
export interface ChapterMeta {
  id: string;
  novelId: string;
  volumeId: string | null;
  title: string;
  sortOrder: number;
  wordCount: number;
  updatedAt: string;
}

export interface ChapterWithContent {
  id: string;
  title: string;
  content: string;
}

export type RevisionReason =
  "auto" | "before_replace" | "before_delete" | "before_restore" | "manual" | "before_ai_insert";

export interface ChapterRevisionMeta {
  id: string;
  chapterId: string;
  reason: RevisionReason;
  wordCount: number;
  createdAt: string;
}

export interface ChapterRevision extends ChapterRevisionMeta {
  content: string;
}

export type RecycleItemType = "novel" | "chapter" | "character" | "setting_entry" | "author_note";

export interface RecycleBinEntry {
  id: string;
  itemType: RecycleItemType;
  itemId: string;
  /** 删除时的标题快照，用于回收站列表展示 */
  title: string;
  /** 章节所属小说 */
  novelId: string | null;
  novelTitle: string | null;
  deletedAt: string;
}

/** 小说区 AI 对话的一条消息（§9 NovelChatMessage）；全局一份，不按小说拆分 */
export interface NovelChatRecord {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "streaming" | "done" | "stopped" | "error";
  provider: string | null;
  model: string | null;
  /** 发送时所在的小说、章节，便于回查 */
  novelId: string | null;
  chapterId: string | null;
  archived: boolean;
  createdAt: string;
}

export type CoreMemoryReason = "compact" | "manual" | "restore";

/** 核心记忆的一个版本（§9 NovelCoreMemory）；最新版本即当前核心记忆 */
export interface CoreMemoryVersion {
  id: string;
  version: number;
  content: string;
  editedByUser: boolean;
  /** 作者手动写入、压缩时必须原样保留的行 */
  userLines: string[];
  reason: CoreMemoryReason;
  createdAt: string;
}

export type AuthorNoteStatus = "open" | "resolved";
export type AuthorNoteSource = "auto" | "manual";

/** 作者交代事项清单的一条（§9 AuthorNote） */
export interface AuthorNote {
  id: string;
  novelId: string | null;
  chapterId: string | null;
  content: string;
  originalQuote: string;
  status: AuthorNoteStatus;
  source: AuthorNoteSource;
  messageId: string | null;
  /** 计划回收伏笔的章节（存章节 id，插入、调整章节顺序后仍指向同一章，§5.5.3 第 9 条） */
  targetChapterId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AuthorNoteFields = Pick<
  AuthorNote,
  "novelId" | "chapterId" | "content" | "originalQuote" | "status"
> & { targetChapterId?: string | null };
