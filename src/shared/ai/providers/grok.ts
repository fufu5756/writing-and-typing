import type { AiProviderAdapter, ChatRequest, ChatResult, TestConnectionResult } from "../types";
import { openAiCompatibleChat, openAiCompatibleTestConnection } from "./openaiCompatible";

export const grokAdapter: AiProviderAdapter = {
  id: "grok",
  displayName: "Grok（xAI）",
  async chat(request: ChatRequest): Promise<ChatResult> {
    return openAiCompatibleChat(request);
  },
  async testConnection(params): Promise<TestConnectionResult> {
    return openAiCompatibleTestConnection(params);
  },
};
