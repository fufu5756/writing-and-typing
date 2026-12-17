import {
  AiError,
  type AiMessage,
  type AiProviderAdapter,
  type ChatRequest,
  type ChatResult,
  type TestConnectionResult,
} from "../types";
import { backendHttp } from "../backendHttp";

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
  error?: { message?: string; status?: string; code?: number };
}

function joinBaseUrl(baseUrl: string, path: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return `${trimmed}${path.startsWith("/") ? path : `/${path}`}`;
}

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

export function splitSystem(messages: AiMessage[]): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<{ role: string; parts: GeminiPart[] }>;
} {
  const systemParts = messages.filter((m) => m.role === "system").map((m) => m.content);
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [
        { text: m.content },
        ...(m.images ?? []).map((image) => ({
          inlineData: { mimeType: image.mimeType, data: image.dataBase64 },
        })),
      ],
    }));
  return {
    systemInstruction:
      systemParts.length > 0 ? { parts: [{ text: systemParts.join("\n\n") }] } : undefined,
    contents,
  };
}

function mapGeminiError(status: number, body: string): AiError {
  const lower = body.toLowerCase();
  if (status === 401 || status === 403 || lower.includes("api key")) {
    return new AiError("unauthorized", body || "Unauthorized");
  }
  if (status === 404) return new AiError("not_found", body || "Not found");
  if (status === 429) return new AiError("rate_limit", body || "Rate limited");
  if (lower.includes("token") || lower.includes("context")) {
    return new AiError("context_length", body || "Context length exceeded");
  }
  return new AiError("unknown", body || `HTTP ${status}`);
}

function extractGeminiText(data: GeminiResponse): string {
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
}

function parseGeminiSse(rawChunk: string, carry: { buffer: string }): string {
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
      const parsed = JSON.parse(payload) as GeminiResponse;
      piece += extractGeminiText(parsed);
    } catch {
      // ignore
    }
  }
  return piece;
}

/**
 * Gemini Generative Language API（计划书 §8.2）。
 * HTTP 由 Rust 后端发出。
 */
export const geminiAdapter: AiProviderAdapter = {
  id: "gemini",
  displayName: "Gemini",
  async chat(request: ChatRequest): Promise<ChatResult> {
    const stream = Boolean(request.options?.onChunk);
    const action = stream ? "streamGenerateContent" : "generateContent";
    const url =
      joinBaseUrl(
        request.baseUrl,
        `/v1beta/models/${encodeURIComponent(request.model)}:${action}`,
      ) +
      `?key=${encodeURIComponent(request.apiKey)}` +
      (stream ? "&alt=sse" : "");

    const { systemInstruction, contents } = splitSystem(request.messages);
    const body = JSON.stringify({
      contents,
      systemInstruction,
      generationConfig: {
        temperature: request.options?.temperature,
        maxOutputTokens: request.options?.maxTokens,
      },
    });

    if (!stream) {
      const response = await backendHttp({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        proxyUrl: request.options?.proxyUrl,
        signal: request.options?.signal,
      });
      if (response.status < 200 || response.status >= 300) {
        throw mapGeminiError(response.status, response.body);
      }
      const data = JSON.parse(response.body) as GeminiResponse;
      if (data.error?.message) {
        throw mapGeminiError(response.status, data.error.message);
      }
      return { content: extractGeminiText(data) };
    }

    const carry = { buffer: "" };
    let full = "";
    const response = await backendHttp({
      url,
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body,
      proxyUrl: request.options?.proxyUrl,
      signal: request.options?.signal,
      onChunk: (raw) => {
        const piece = parseGeminiSse(raw, carry);
        if (piece) {
          full += piece;
          request.options?.onChunk?.(piece);
        }
      },
    });

    if (response.status < 200 || response.status >= 300) {
      throw mapGeminiError(response.status, response.body);
    }
    if (!full && response.body) {
      try {
        full = extractGeminiText(JSON.parse(response.body) as GeminiResponse);
      } catch {
        // keep
      }
    }
    return { content: full };
  },
  async testConnection(params): Promise<TestConnectionResult> {
    const started = Date.now();
    try {
      const result = await geminiAdapter.chat({
        provider: "gemini",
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
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - started,
      };
    }
  },
};
