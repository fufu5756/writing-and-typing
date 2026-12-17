/**
 * 参考面板打开时，窄窗口收起占地方的侧栏（§17）。
 * 1366 宽是常见笔记本；目录 240 + 信息栏 340 + 参考栏会把正文挤得很窄，所以这个宽度及以下自动收起。
 */
export const REFERENCE_COLLAPSE_MAX_WIDTH = 1440;

export function shouldCollapseSidePanels(width: number): boolean {
  return width <= REFERENCE_COLLAPSE_MAX_WIDTH;
}
