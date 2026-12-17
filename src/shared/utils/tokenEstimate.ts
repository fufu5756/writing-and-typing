import { AI_IMAGE_TOKEN_ESTIMATE } from "../constants";

/**
 * 粗略 token 估算：中文约 1.5 字/token，英文约 4 字符/token。
 * 仅用于费用提示与上下文用量条，非精确计费。中文标点、全角字符按中文计。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = text.match(/[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/g)?.length ?? 0;
  const rest = text.length - cjk;
  return Math.ceil(cjk / 1.5 + rest / 4);
}

export function estimateMessagesTokens(
  messages: Array<{ content: string; images?: readonly unknown[] }>,
): number {
  return messages.reduce(
    (sum, m) => sum + estimateTokens(m.content) + (m.images?.length ?? 0) * AI_IMAGE_TOKEN_ESTIMATE,
    0,
  );
}
