import { PLACEHOLDER_COVER_COLORS } from "../constants";
import { normalizeNovelTitle } from "./titles";

/** §5.2：无封面时用标题首字 + 柔和底色生成占位封面 */
export function placeholderCoverInitial(title: string): string {
  return Array.from(normalizeNovelTitle(title))[0] ?? "书";
}

/** 同一标题总得到同一底色 */
export function placeholderCoverColor(title: string): string {
  let hash = 0;
  for (const char of normalizeNovelTitle(title)) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return (
    PLACEHOLDER_COVER_COLORS[hash % PLACEHOLDER_COVER_COLORS.length] ?? PLACEHOLDER_COVER_COLORS[0]
  );
}
