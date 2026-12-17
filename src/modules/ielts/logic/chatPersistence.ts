import type {
  ChatMessage,
  ChatMessageMeta,
  ChatPersistence,
} from "../../../shared/components/AiChatWindow/chatSession";
import * as repo from "../data/chatRepository";
import type { IeltsChatRecord } from "../types";
import { deleteImages, loadImages, saveMessageImages } from "./imageService";

function toChatMessage(record: IeltsChatRecord): ChatMessage {
  return {
    id: record.id,
    role: record.role,
    content: record.content,
    status: record.status,
    createdAt: record.createdAt,
    ...(record.action ? { action: record.action } : {}),
  };
}

/** 未归档的消息连同各自的图片 */
export async function loadActiveMessages(essayId: string): Promise<ChatMessage[]> {
  const records = await repo.listChatMessages(essayId, false);
  const images = await repo.listChatImagesOfMessages(
    records.filter((r) => r.role === "user").map((r) => r.id),
  );
  const loaded = await loadImages(images);
  const byId = new Map(loaded.map((image) => [image.id, image]));
  return records.map((record) => {
    const message = toChatMessage(record);
    const own = images
      .filter((image) => image.messageId === record.id)
      .map((image) => byId.get(image.id))
      .filter((image) => image !== undefined);
    return own.length > 0 ? { ...message, images: own } : message;
  });
}

/**
 * §7.3：每篇作文保存自己的对话（永久保存在本地数据库）；附加的图片写进数据目录的 ielts-images/，
 * 记录属于哪篇作文的哪条消息。读取时只取未归档的对话，已归档的仍在库里。
 */
export function createIeltsChatPersistence(essayId: string): ChatPersistence {
  return {
    async load() {
      await repo.markInterruptedMessages(essayId);
      const [messages, archivedCount] = await Promise.all([
        loadActiveMessages(essayId),
        repo.countArchivedMessages(essayId),
      ]);
      return { messages, archivedCount };
    },
    async append(message: ChatMessage, meta: ChatMessageMeta) {
      if (message.images?.length) await saveMessageImages(essayId, message.id, message.images);
      await repo.insertChatMessage({
        id: message.id,
        essayId,
        role: message.role,
        content: message.content,
        status: message.status,
        action: message.action ?? null,
        provider: meta.provider ?? null,
        model: meta.model ?? null,
        archived: false,
        createdAt: message.createdAt,
      });
    },
    async update(id, patch) {
      await repo.updateChatMessage(id, patch);
    },
    async remove(ids) {
      await deleteImages(await repo.listChatImagesOfMessages(ids));
      await repo.deleteChatMessages(ids);
    },
  };
}
