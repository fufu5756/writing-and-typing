import { DEFAULT_MODEL_CONTEXT_LIMIT, PRESET_MODEL_CONTEXT_LIMITS } from "../constants";
import type { AppSettings, ProviderSettings } from "../settings/types";
import { estimateMessagesTokens, estimateTokens } from "../utils/tokenEstimate";
import { chat } from "./chat";
import type { AiMessage, AiProviderId } from "./types";

export function contextLimitOf(providerSettings: ProviderSettings): number {
  return (
    providerSettings.contextLimit ??
    PRESET_MODEL_CONTEXT_LIMITS[providerSettings.model] ??
    DEFAULT_MODEL_CONTEXT_LIMIT
  );
}

/** 给模型回复留出的 token：上限的 15%，最多 8000 */
export function replyReserveTokens(contextLimit: number): number {
  return Math.min(8000, Math.floor(contextLimit * 0.15));
}

export type CompleteFn = (messages: AiMessage[], signal?: AbortSignal) => Promise<string>;

export interface BackgroundModel {
  provider: AiProviderId;
  model: string;
  contextLimit: number;
  complete: CompleteFn;
}

/**
 * 后台任务（摘要、提取交代、压缩）用的模型：默认服务商，没配 Key 时用第一个配了 Key 的。
 * 用流式接收，长任务持续有数据，不会触发 60 秒空闲超时。
 */
export function pickBackgroundModel(
  settings: AppSettings,
  recordUsage?: (tokens: number) => Promise<void>,
): BackgroundModel | null {
  const ids = Object.keys(settings.providers) as AiProviderId[];
  const provider = settings.providers[settings.defaultProvider].apiKey.trim()
    ? settings.defaultProvider
    : ids.find((id) => settings.providers[id].apiKey.trim());
  if (!provider) return null;
  const config = settings.providers[provider];
  return {
    provider,
    model: config.model,
    contextLimit: contextLimitOf(config),
    complete: async (messages, signal) => {
      let text = "";
      const result = await chat({
        provider,
        model: config.model,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        messages,
        options: {
          signal,
          temperature: 0.3,
          proxyUrl: settings.customProxyUrl || undefined,
          onChunk: (chunk) => {
            text += chunk;
          },
        },
      });
      const content = text || result.content;
      void recordUsage?.(estimateMessagesTokens(messages) + estimateTokens(content)).catch(
        () => undefined,
      );
      return content;
    },
  };
}
