import { getProviderAdapter } from "./providers";
import type { ChatRequest, ChatResult, TestConnectionResult } from "./types";
import { AiError } from "./types";

/**
 * 统一 AI 调用入口（计划书 §8.2 / §12.1）。
 * 三个模块都通过此函数调用，屏蔽三家差异。
 */
export async function chat(request: ChatRequest): Promise<ChatResult> {
  if (!request.apiKey.trim()) {
    throw new AiError("unauthorized", "尚未配置 API Key");
  }
  const adapter = getProviderAdapter(request.provider);
  return adapter.chat(request);
}

export async function testProviderConnection(params: {
  provider: ChatRequest["provider"];
  apiKey: string;
  baseUrl: string;
  model: string;
  proxyUrl?: string;
}): Promise<TestConnectionResult> {
  if (!params.apiKey.trim()) {
    return { ok: false, message: "请先填写 API Key" };
  }
  if (!params.model.trim()) {
    return { ok: false, message: "请先填写模型名称" };
  }
  const adapter = getProviderAdapter(params.provider);
  return adapter.testConnection({
    apiKey: params.apiKey,
    baseUrl: params.baseUrl,
    model: params.model,
    proxyUrl: params.proxyUrl,
  });
}
