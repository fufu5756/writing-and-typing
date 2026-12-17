import type { AiProviderAdapter, AiProviderId } from "../types";
import { deepseekAdapter } from "./deepseek";
import { grokAdapter } from "./grok";
import { geminiAdapter } from "./gemini";

const registry: Record<AiProviderId, AiProviderAdapter> = {
  deepseek: deepseekAdapter,
  grok: grokAdapter,
  gemini: geminiAdapter,
};

export function getProviderAdapter(id: AiProviderId): AiProviderAdapter {
  return registry[id];
}

export function listProviderAdapters(): AiProviderAdapter[] {
  return Object.values(registry);
}

/** 新增服务商：实现 AiProviderAdapter 并在此注册（计划书 §12.2） */
export function registerProviderAdapter(adapter: AiProviderAdapter): void {
  registry[adapter.id] = adapter;
}
