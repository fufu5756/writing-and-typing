import {
  AI_WINDOW_DEFAULT_HEIGHT,
  AI_WINDOW_DEFAULT_OFFSET,
  AI_WINDOW_DEFAULT_WIDTH,
  AI_WINDOW_EDGE_MARGIN,
  AI_WINDOW_MIN_HEIGHT,
  AI_WINDOW_MIN_WIDTH,
} from "../../constants";

/** 小窗口位置以右下角为锚：right / bottom 为离视口右边、下边的距离 */
export interface AiWindowLayout {
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const DEFAULT_AI_WINDOW_LAYOUT: AiWindowLayout = {
  right: AI_WINDOW_DEFAULT_OFFSET,
  bottom: AI_WINDOW_DEFAULT_OFFSET,
  width: AI_WINDOW_DEFAULT_WIDTH,
  height: AI_WINDOW_DEFAULT_HEIGHT,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** 保证小窗口不小于最小尺寸、不超出视口（窗口缩小后再打开也不会跑到屏幕外） */
export function clampLayout(
  layout: AiWindowLayout,
  viewport: { width: number; height: number },
): AiWindowLayout {
  const margin = AI_WINDOW_EDGE_MARGIN;
  const width = clamp(layout.width, AI_WINDOW_MIN_WIDTH, viewport.width - margin * 2);
  const height = clamp(layout.height, AI_WINDOW_MIN_HEIGHT, viewport.height - margin * 2);
  return {
    width,
    height,
    right: clamp(layout.right, margin, viewport.width - width - margin),
    bottom: clamp(layout.bottom, margin, viewport.height - height - margin),
  };
}

/** 拖动标题栏：鼠标右移 → right 变小 */
export function movedLayout(start: AiWindowLayout, dx: number, dy: number): AiWindowLayout {
  return { ...start, right: start.right - dx, bottom: start.bottom - dy };
}

/** 拖动左上角改大小：右下角不动，向左上拖变大 */
export function resizedLayout(start: AiWindowLayout, dx: number, dy: number): AiWindowLayout {
  return { ...start, width: start.width - dx, height: start.height - dy };
}

/** 读取已保存的布局：缺项或坏值逐项回退默认 */
export function parseLayout(value: unknown): AiWindowLayout {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<
    Record<keyof AiWindowLayout, unknown>
  >;
  const pick = (key: keyof AiWindowLayout) =>
    typeof raw[key] === "number" && Number.isFinite(raw[key])
      ? (raw[key] as number)
      : DEFAULT_AI_WINDOW_LAYOUT[key];
  return {
    right: pick("right"),
    bottom: pick("bottom"),
    width: pick("width"),
    height: pick("height"),
  };
}
