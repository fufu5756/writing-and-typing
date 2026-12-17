/** 计划书 §8：统一 AI 接入类型 */

export type AiProviderId = "deepseek" | "grok" | "gemini";

export type AiRole = "system" | "user" | "assistant";

/** 随消息发送的图片（base64，不含 data: 前缀） */
export interface AiImage {
  mimeType: string;
  dataBase64: string;
}

export interface AiMessage {
  role: AiRole;
  content: string;
  /** 只用于 user 消息；模型不支持看图时调用方不要传 */
  images?: AiImage[];
}

export interface ChatOptions {
  /** 温度等可选参数 */
  temperature?: number;
  /** 最大输出 token */
  maxTokens?: number;
  /** 自定义代理地址（留空则跟随系统代理，计划书 §16.3） */
  proxyUrl?: string;
  /** AbortSignal：用于停止生成 */
  signal?: AbortSignal;
  /** 流式增量回调 */
  onChunk?: (text: string) => void;
}

export interface ChatRequest {
  provider: AiProviderId;
  model: string;
  messages: AiMessage[];
  apiKey: string;
  baseUrl: string;
  options?: ChatOptions;
}

export interface ChatResult {
  content: string;
  /** 若服务商返回用量则填入 */
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

export interface AiProviderAdapter {
  id: AiProviderId;
  displayName: string;
  /** 非流式或流式统一入口 */
  chat(request: ChatRequest): Promise<ChatResult>;
  testConnection(params: {
    apiKey: string;
    baseUrl: string;
    model: string;
    proxyUrl?: string;
  }): Promise<TestConnectionResult>;
}

export class AiError extends Error {
  readonly code:
    | "network"
    | "unauthorized"
    | "rate_limit"
    | "context_length"
    | "not_found"
    | "timeout"
    | "proxy"
    | "unknown"
    | "cancelled";

  constructor(code: AiError["code"], message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AiError";
    this.code = code;
  }
}

/** 将错误转为简体中文友好提示（计划书 §8.2） */
export function formatAiErrorMessage(error: unknown): string {
  if (error instanceof AiError) {
    switch (error.code) {
      case "unauthorized":
        return "API Key 无效或未授权，请检查设置。";
      case "rate_limit":
        return "请求过于频繁或余额不足，请稍后重试。";
      case "context_length":
        return "上下文过长，超出模型上限。";
      case "not_found":
        return "模型不存在或接口地址不正确。";
      case "timeout":
        return "长时间无响应，已超时。可检查网络或代理后重试。";
      case "proxy":
        return `代理错误：${error.message}。可开启代理软件的 TUN 模式，或填写自定义代理。`;
      case "network":
        return `无法连接：${error.message}。请检查网络、系统代理或自定义代理设置。`;
      case "cancelled":
        return "已停止生成。";
      default:
        return error.message || "未知错误";
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "未知错误";
}
