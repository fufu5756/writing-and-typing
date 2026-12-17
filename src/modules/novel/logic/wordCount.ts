/**
 * 小说字数（计划书 §5.4、§16.1）：按字符数统计，不含任何空白和换行，标点计入。
 * 按 Unicode 码点计数，避免生僻字（代理对）被算成 2 个字。
 */
export function countNovelChars(text: string): number {
  let count = 0;
  for (const char of text) {
    if (!/\s/u.test(char)) count += 1;
  }
  return count;
}
