import { deleteCoverFile, readCoverFile, writeCoverFile } from "../../../shared/files/appFiles";
import { createId } from "../../../shared/utils/id";
import {
  COVER_ACCEPTED_TYPES,
  COVER_JPEG_QUALITY,
  COVER_LARGE_FILE_BYTES,
  COVER_MAX_EDGE_PX,
} from "../constants";
import { getNovel, updateNovelFields } from "../data/novelRepository";

export class CoverError extends Error {}

export function isAcceptedCoverType(type: string): boolean {
  return (COVER_ACCEPTED_TYPES as readonly string[]).includes(type);
}

export function isLargeCoverFile(sizeBytes: number): boolean {
  return sizeBytes > COVER_LARGE_FILE_BYTES;
}

/** 按最长边等比缩放 */
export function fitWithin(width: number, height: number, maxEdge: number = COVER_MAX_EDGE_PX) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * §16.4：所有封面统一缩放到 1200px 以内并转 JPEG，再大的原图也不会拖慢书架。
 */
async function compressToJpegBase64(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new CoverError("无法读取这张图片，请换一张 jpg / png / webp 图片。");
  });
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new CoverError("无法处理图片。");
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", COVER_JPEG_QUALITY);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

export async function setNovelCover(novelId: string, file: File): Promise<string> {
  if (!isAcceptedCoverType(file.type)) {
    throw new CoverError("只支持 jpg、png、webp 格式的图片。");
  }
  const novel = await getNovel(novelId);
  if (!novel) throw new CoverError("小说不存在。");
  const base64 = await compressToJpegBase64(file);
  const fileName = `cover-${createId()}.jpg`;
  await writeCoverFile(fileName, base64);
  await updateNovelFields(novelId, { coverFile: fileName });
  if (novel.coverFile) await deleteCoverFile(novel.coverFile).catch(() => undefined);
  return fileName;
}

export async function removeNovelCover(novelId: string): Promise<void> {
  const novel = await getNovel(novelId);
  if (!novel?.coverFile) return;
  await updateNovelFields(novelId, { coverFile: null });
  await deleteCoverFile(novel.coverFile).catch(() => undefined);
}

const coverUrlCache = new Map<string, string>();

/** 读出封面供 <img> 使用；文件丢失时返回 null，界面回退到占位封面 */
export async function loadCoverUrl(fileName: string): Promise<string | null> {
  const cached = coverUrlCache.get(fileName);
  if (cached) return cached;
  const base64 = await readCoverFile(fileName).catch(() => null);
  if (!base64) return null;
  const url = `data:image/jpeg;base64,${base64}`;
  coverUrlCache.set(fileName, url);
  return url;
}
