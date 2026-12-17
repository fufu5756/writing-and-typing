/**
 * 把 `movingId` 移到 `targetId` 所在的位置（拖拽排序）。任一 id 不存在时原样返回。
 */
export function moveItem(ids: string[], movingId: string, targetId: string): string[] {
  const from = ids.indexOf(movingId);
  const to = ids.indexOf(targetId);
  if (from === -1 || to === -1 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, movingId);
  return next;
}

/** 上移 / 下移一位（人物、设定条目排序） */
export function shiftItem(ids: string[], id: string, offset: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + offset;
  if (from === -1 || to < 0 || to >= ids.length) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
