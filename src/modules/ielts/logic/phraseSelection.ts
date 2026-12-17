/** 选中文字如果落在雅思 AI 窗口里，加入短语本时用这段，否则用整条回复。 */
export function selectedPhraseText(root: Element | null): string {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !root) return "";
  const text = selection.toString().trim();
  if (!text) return "";
  const node = selection.anchorNode;
  if (!node || !root.contains(node)) return "";
  return text;
}
