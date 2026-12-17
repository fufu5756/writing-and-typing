/**
 * §16.3 第 4 条：发送前估算 token；超过设定值（默认 10 万）时提示费用并确认。
 * 调用方应先按预算精简资料（小说区用摘要、检索和压缩）；精简后仍超过上下文上限时再提示。
 */
export interface RequestBudgetCheck {
  needsConfirm: boolean;
  message: string;
}

export function checkRequestBudget(params: {
  estimatedTokens: number;
  confirmThreshold: number;
  contextLimit: number;
}): RequestBudgetCheck {
  const { estimatedTokens, confirmThreshold, contextLimit } = params;
  const lines: string[] = [];
  if (confirmThreshold > 0 && estimatedTokens > confirmThreshold) {
    lines.push(
      `本次请求内容较多（约 ${estimatedTokens.toLocaleString()} tokens，超过设定的 ${confirmThreshold.toLocaleString()}），可能产生较高费用。`,
    );
  }
  if (contextLimit > 0 && estimatedTokens > contextLimit) {
    lines.push(
      `预计超过当前模型的上下文上限（${contextLimit.toLocaleString()} tokens），请求可能失败。可以换用上限更大的模型，或先压缩记忆。`,
    );
  }
  return { needsConfirm: lines.length > 0, message: lines.join("\n") };
}
