import type {
  ChatMessage,
  ChatMessageMeta,
  ChatPersistence,
} from "../../../shared/components/AiChatWindow/chatSession";
import * as repo from "../data/chatMessageRepository";
import type { NovelChatRecord } from "../types";
import { extractSearchTerms, rankDocuments, snippetAround } from "./retrieval";

function toChatMessage(record: NovelChatRecord): ChatMessage {
  return {
    id: record.id,
    role: record.role,
    content: record.content,
    status: record.status,
    createdAt: record.createdAt,
  };
}

/**
 * §5.5.3：小说区对话永久保存在本地数据库（全局一份，记录发送时所在的小说和章节）。
 * 读取时只取未归档的对话；已归档的仍在库里，可在「记忆」面板查看。
 */
export function createNovelChatPersistence(): ChatPersistence {
  return {
    async load() {
      await repo.markInterruptedMessages();
      const [records, archivedCount] = await Promise.all([
        repo.listChatMessages(false),
        repo.countArchivedMessages(),
      ]);
      return { messages: records.map(toChatMessage), archivedCount };
    },
    async append(message: ChatMessage, meta: ChatMessageMeta) {
      await repo.insertChatMessage({
        ...message,
        provider: meta.provider ?? null,
        model: meta.model ?? null,
        novelId: meta.novelId ?? null,
        chapterId: meta.chapterId ?? null,
        archived: false,
      });
    },
    async update(id, patch) {
      await repo.updateChatMessage(id, patch);
    },
    async remove(ids) {
      await repo.deleteChatMessages(ids);
    },
  };
}

export function listAllChatRecords(): Promise<NovelChatRecord[]> {
  return repo.listChatMessages(null);
}

export function listArchivedChatRecords(): Promise<NovelChatRecord[]> {
  return repo.listChatMessages(true);
}

export interface ChatSearchHit {
  record: NovelChatRecord;
  snippet: string;
}

/** 「对话记录」页的搜索：先按整段文字查找，找不到再按关键词打分 */
export function searchChatRecords(records: NovelChatRecord[], query: string): ChatSearchHit[] {
  const q = query.trim();
  if (!q) return records.map((record) => ({ record, snippet: record.content }));
  const exact = records.filter((r) => r.content.toLowerCase().includes(q.toLowerCase()));
  if (exact.length > 0) {
    return exact.map((record) => ({
      record,
      snippet: snippetAround(record.content, [q.toLowerCase()]),
    }));
  }
  const terms = extractSearchTerms({ question: q, entities: [q] });
  return rankDocuments(records, (r) => r.content, terms, 0.5).map((hit) => ({
    record: hit.item,
    snippet: snippetAround(hit.item.content, hit.matched),
  }));
}
