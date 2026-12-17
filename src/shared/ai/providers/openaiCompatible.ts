import {
  AiError,
  type AiMessage,
  type ChatRequest,
  type ChatResult,
  type TestConnectionResult,
} from "../types";
import { backendHttp } from "../backendHttp";

interface OpenAiChatResponse {
  choices?: Array<{
    message?: { content?: string | null };
    delta?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string; type?: string; code?: string };
}

function joinBaseUrl(baseUrl: string, path: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return `${trimmed}${path.startsWith("/") ? path : `/${path}`}`;
}

function mapHttpError(status: number, bodyText: string): AiError {
  const lower = bodyText.toLowerCase();
  if (status === 401 || status === 403) {
    return new AiError("unauthorized", bodyText || "Unauthorized");
  }
  if (status === 404) {
    return new AiError("not_found", bodyText || "Not found");
  }
  if (status === 429 || lower.includes("rate") || lower.includes("quota")) {
    return new AiError("rate_limit", bodyText || "Rate limited");
  }
  if (lower.includes("context") || lower.includes("token") || status === 413) {
    return new AiError("context_length", bodyText || "Context length exceeded");
  }
  return new AiError("unknown", bodyText || `HTTP ${status}`);
}

type OpenAiContentPart =
  { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

/** 带图片的消息用 content 数组（OpenAI 视觉格式），其余保持纯文本 */
export function toOpenAiMessages(
  messages: AiMessage[],
): Array<{ role: string; content: string | OpenAiContentPart[] }> {
  return messages.map((m) => {
    if (!m.images?.length) return { role: m.role, content: m.content };
    const parts: OpenAiContentPart[] = [{ type: "text", text: m.content }];
    for (const image of m.images) {
      parts.push({
        type: "image_url",
        image_url: { url: `data:${image.mimeType};base64,${image.dataBase64}` },
      });
    }
    return { role: m.role, content: parts };
  });
}

function parseSseDeltaContent(rawChunk: string, carry: { buffer: string }): string {
  carry.buffer += rawChunk;
  const lines = carry.buffer.split("\n");
  carry.buffer = lines.pop() ?? "";
  let piece = "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload) as OpenAiChatResponse;
      piece += parsed.choices?.[0]?.delta?.content ?? "";
    } catch {
      // 忽略无法解析的片段
    }
  }
  return piece;
}

/**
 * DeepSeek / Grok（xAI）兼容 OpenAI Chat Completions（计划书 §8.2）。
 * 实际 HTTP 由 Rust 后端发出。
 */
export async function openAiCompatibleChat(request: ChatRequest): Promise<ChatResult> {
  const url = joinBaseUrl(request.baseUrl, "/chat/completions");
  const stream = Boolean(request.options?.onChunk);
  const body = JSON.stringify({
    model: request.model,
    messages: toOpenAiMessages(request.messages),
    stream,
    temperature: request.options?.temperature,
    max_tokens: request.options?.maxTokens,
  });

  if (!stream) {
    const response = await backendHttp({
      url,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${request.apiKey}`,
      },
      body,
      proxyUrl: request.options?.proxyUrl,
      signal: request.options?.signal,
    });
    if (response.status < 200 || response.status >= 300) {
      throw mapHttpError(response.status, response.body);
    }
    const data = JSON.parse(response.body) as OpenAiChatResponse;
    if (data.error?.message) {
      throw mapHttpError(response.status, data.error.message);
    }
    return {
      content: data.choices?.[0]?.message?.content ?? "",
      usage: {
        promptTokens: data.usage?.prompt_tokens,
        completionTokens: data.usage?.completion_tokens,
        totalTokens: data.usage?.total_tokens,
      },
    };
  }

  const carry = { buffer: "" };
  let full = "";
  const response = await backendHttp({
    url,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${request.apiKey}`,
      Accept: "text/event-stream",
    },
    body,
    proxyUrl: request.options?.proxyUrl,
    signal: request.options?.signal,
    onChunk: (raw) => {
      const piece = parseSseDeltaContent(raw, carry);
      if (piece) {
        full += piece;
        request.options?.onChunk?.(piece);
      }
    },
  });

  if (response.status < 200 || response.status >= 300) {
    throw mapHttpError(response.status, response.body);
  }

  // 若流式过程中已累积内容则用之；否则尝试把整包当非 SSE JSON
  if (!full && response.body) {
    try {
      const data = JSON.parse(response.body) as OpenAiChatResponse;
      full = data.choices?.[0]?.message?.content ?? "";
    } catch {
      // keep empty
    }
  }

  return { content: full };
}

export async function openAiCompatibleTestConnection(params: {
  apiKey: string;
  baseUrl: string;
  model: string;
  proxyUrl?: string;
}): Promise<TestConnectionResult> {
  const started = Date.now();
  try {
    const result = await openAiCompatibleChat({
      provider: "deepseek",
      model: params.model,
      apiKey: params.apiKey,
      baseUrl: params.baseUrl,
      messages: [{ role: "user", content: "ping" }],
      options: { maxTokens: 8, proxyUrl: params.proxyUrl },
    });
    return {
      ok: true,
      message: result.content ? "连接成功" : "连接成功（空回复）",
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    const message =
      error instanceof AiError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    return { ok: false, message, latencyMs: Date.now() - started };
  }
}
