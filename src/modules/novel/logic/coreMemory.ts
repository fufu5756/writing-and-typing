/**
 * §5.5.3：核心记忆可由作者手动编辑，手动写入的内容在压缩时必须保留。
 * 以「行」为单位跟踪：作者保存时新出现的行记为手动行；作者删掉的手动行不再保留。
 */

export const USER_LINES_HEADING = "【作者手动写入，必须保留】";

function normalizeLines(content: string): string[] {
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line !== USER_LINES_HEADING);
}

/** 作者手动保存核心记忆后，哪些行算作者写的 */
export function computeUserLines(
  previousContent: string,
  previousUserLines: string[],
  nextContent: string,
): string[] {
  const nextLines = normalizeLines(nextContent);
  const nextSet = new Set(nextLines);
  const previousSet = new Set(normalizeLines(previousContent));
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (line: string) => {
    if (!seen.has(line)) {
      seen.add(line);
      result.push(line);
    }
  };
  for (const line of previousUserLines) if (nextSet.has(line.trim())) push(line.trim());
  for (const line of nextLines) if (!previousSet.has(line)) push(line);
  return result;
}

/** 压缩结果里缺了作者手动写的行时补回末尾 */
export function ensureUserLines(
  content: string,
  userLines: string[],
): { content: string; restored: string[] } {
  const present = new Set(normalizeLines(content));
  const missing = userLines.filter((line) => !present.has(line.trim()));
  if (missing.length === 0) return { content: content.trim(), restored: [] };
  return {
    content: `${content.trim()}\n\n${USER_LINES_HEADING}\n${missing.join("\n")}`.trim(),
    restored: missing,
  };
}
