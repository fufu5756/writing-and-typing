import type { ChatImage } from "../../../shared/components/AiChatWindow/chatSession";
import {
  deleteIeltsImageFile,
  readIeltsImageFile,
  writeIeltsImageFile,
} from "../../../shared/files/appFiles";
import { createId, nowIso } from "../../../shared/utils/id";
import { IMAGE_JPEG_QUALITY, IMAGE_MAX_EDGE_PX, IMAGE_MAX_SOURCE_BYTES } from "../constants";
import * as repo from "../data/chatRepository";
import type { IeltsChatImageRecord } from "../types";

export class ImageError extends Error {}

/** 按最长边等比缩放 */
export function fitWithin(width: number, height: number, maxEdge: number = IMAGE_MAX_EDGE_PX) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * §7.3「图片过大时先压缩再发送」：统一缩到长边 1600px 以内并转 JPEG（截图里的文字仍清楚），
 * 透明背景填白色。
 */
export async function prepareChatImage(file: Blob): Promise<ChatImage> {
  if (file.type && !file.type.startsWith("image/")) {
    throw new ImageError("只能附加图片文件。");
  }
  if (file.size > IMAGE_MAX_SOURCE_BYTES) {
    throw new ImageError(
      `图片太大（超过 ${Math.round(IMAGE_MAX_SOURCE_BYTES / 1024 / 1024)} MB），请先截取需要的部分。`,
    );
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new ImageError("无法读取这张图片，请换一张 jpg / png / webp 图片。");
  });
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new ImageError("无法处理图片。");
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", IMAGE_JPEG_QUALITY);
  return {
    id: createId(),
    mimeType: "image/jpeg",
    dataBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
  };
}

function extensionOf(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  return "jpg";
}

function base64Bytes(dataBase64: string): number {
  const padding = dataBase64.endsWith("==") ? 2 : dataBase64.endsWith("=") ? 1 : 0;
  return Math.floor((dataBase64.length * 3) / 4) - padding;
}

/** 先写文件再写记录：记录存在时文件一定在 */
export async function saveMessageImages(
  essayId: string,
  messageId: string,
  images: ChatImage[],
): Promise<void> {
  const createdAt = nowIso();
  for (const [position, image] of images.entries()) {
    const fileName = `img-${image.id}.${extensionOf(image.mimeType)}`;
    await writeIeltsImageFile(fileName, image.dataBase64);
    await repo.insertChatImage({
      id: image.id,
      essayId,
      messageId,
      fileName,
      mimeType: image.mimeType,
      sizeBytes: base64Bytes(image.dataBase64),
      position,
      createdAt,
    });
  }
}

/** 文件丢失时跳过这张图（对话本身照常显示） */
export async function loadImages(records: IeltsChatImageRecord[]): Promise<ChatImage[]> {
  const result: ChatImage[] = [];
  for (const record of records) {
    const data = await readIeltsImageFile(record.fileName).catch(() => null);
    if (data) result.push({ id: record.id, mimeType: record.mimeType, dataBase64: data });
  }
  return result;
}

export async function deleteImages(records: IeltsChatImageRecord[]): Promise<void> {
  await repo.deleteChatImageRows(records.map((r) => r.id));
  for (const record of records) {
    await deleteIeltsImageFile(record.fileName).catch(() => undefined);
  }
}
