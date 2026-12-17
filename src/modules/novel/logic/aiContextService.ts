import { replyReserveTokens } from "../../../shared/ai/background";
import type { NovelAiScope } from "../constants";
import { listChaptersForAi } from "../data/chapterRepository";
import { listCharacters } from "../data/characterRepository";
import { listChatMessages } from "../data/chatMessageRepository";
import { getLatestCoreMemory } from "../data/coreMemoryRepository";
import { listAuthorNotes } from "../data/authorNoteRepository";
import { getNovel, listNovelSummaries } from "../data/novelRepository";
import { listSettingEntries } from "../data/settingEntryRepository";
import { listVolumes } from "../data/volumeRepository";
import type { Novel } from "../types";
import type { AiContextNovel } from "./aiContext";
import { NOVEL_AI_SYSTEM_PROMPT } from "./aiPrompt";
import { assembleNovelRequest, type AssemblyResult, type DialogueMessage } from "./contextAssembly";

export interface NovelAiRequestParams {
  scope: NovelAiScope;
  currentNovelId: string | null;
  currentChapterId: string | null;
  /** 编辑器里当前章节的最新正文（可能还没写入数据库） */
  liveChapterContent?: string | null;
  /** 附带当前位置时传入；只对当前章节有效 */
  cursor?: { anchor: number; head: number } | null;
  history: DialogueMessage[];
  question: string;
  contextLimit: number;
}

async function loadNovel(novel: Novel): Promise<AiContextNovel> {
  const [characters, settingEntries, volumes, chapters] = await Promise.all([
    listCharacters(novel.id),
    listSettingEntries(novel.id),
    listVolumes(novel.id),
    listChaptersForAi(novel.id),
  ]);
  return { novel, characters, settingEntries, volumes, chapters };
}

/** 读取 AI 可见范围内的全部小说资料，当前小说排在最前 */
export async function loadAiNovels(params: {
  scope: NovelAiScope;
  currentNovelId: string | null;
  currentChapterId: string | null;
  liveChapterContent?: string | null;
}): Promise<{ novels: AiContextNovel[]; onlyCurrent: boolean }> {
  const onlyCurrent = params.scope === "current" && params.currentNovelId !== null;
  let novels: Novel[];
  if (onlyCurrent) {
    const current = await getNovel(params.currentNovelId!);
    novels = current ? [current] : [];
  } else {
    novels = await listNovelSummaries();
  }
  const loaded = await Promise.all(novels.map(loadNovel));
  if (params.liveChapterContent != null && params.currentChapterId) {
    for (const item of loaded) {
      for (const chapter of item.chapters) {
        if (
          chapter.id === params.currentChapterId &&
          chapter.content !== params.liveChapterContent
        ) {
          chapter.content = params.liveChapterContent;
          chapter.summaryStale = true;
        }
      }
    }
  }
  const current = loaded.filter((n) => n.novel.id === params.currentNovelId);
  const others = loaded.filter((n) => n.novel.id !== params.currentNovelId);
  return { novels: [...current, ...others], onlyCurrent };
}

/** 每次发送（和预览上下文用量）前调用：从数据库读取最新资料、记忆和交代，按预算组装请求 */
export async function buildNovelAiRequest(params: NovelAiRequestParams): Promise<AssemblyResult> {
  const [{ novels, onlyCurrent }, memory, notes, archived] = await Promise.all([
    loadAiNovels(params),
    getLatestCoreMemory(),
    listAuthorNotes(),
    listChatMessages(true),
  ]);
  return assembleNovelRequest({
    systemPrompt: NOVEL_AI_SYSTEM_PROMPT,
    coreMemory: memory?.content ?? "",
    notes,
    novels,
    currentNovelId: params.currentNovelId,
    currentChapterId: params.currentChapterId,
    cursor: params.cursor ?? null,
    history: params.history,
    archived: archived
      .filter((m) => m.content.trim())
      .map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt })),
    question: params.question,
    budget: Math.max(0, params.contextLimit - replyReserveTokens(params.contextLimit)),
    onlyCurrentNovel: onlyCurrent,
  });
}
