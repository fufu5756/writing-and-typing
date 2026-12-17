import { Channel, invoke } from "@tauri-apps/api/core";
import { AI_IDLE_TIMEOUT_MS } from "../constants";
import { isTauriRuntime } from "../utils/isTauri";
import { AiError } from "./types";

export interface BackendHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  proxyMode: string;
}

export interface BackendHttpRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** 留空则后端跟随系统代理 / 环境变量（计划书 §16.3） */
  proxyUrl?: string;
  /** 触发 abort 时调用后端 `ai_http_cancel`，真正断开连接 */
  signal?: AbortSignal;
  /** 若提供则走流式命令，onChunk 收到解码后的原始文本块 */
  onChunk?: (chunk: string) => void;
  /** 连续这么久没有收到任何新内容（含流式片段）即超时；默认 60 秒，不按总时长计 */
  idleTimeoutMs?: number;
}

type StreamEvent =
  { type: "chunk"; data: string } | { type: "done" } | { type: "error"; data: string };

/** 与 Rust `CANCELLED_ERROR_PREFIX` 保持一致 */
const BACKEND_CANCELLED_PREFIX = "AI_REQUEST_CANCELLED";

let requestSequence = 0;

export function createRequestId(): string {
  requestSequence += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return `ai-${Date.now().toString(36)}-${requestSequence.toString(36)}-${random}`;
}

function cancelledError(): AiError {
  return new AiError("cancelled", "请求已取消");
}

function idleTimeoutError(ms: number): AiError {
  return new AiError("timeout", `连续 ${Math.round(ms / 1000)} 秒没有收到新内容`);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mapInvokeError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  const message = errorText(error);
  if (message.startsWith(BACKEND_CANCELLED_PREFIX)) return cancelledError();
  const lower = message.toLowerCase();
  if (lower.includes("proxy") || lower.includes("tun")) {
    return new AiError("proxy", message, { cause: error });
  }
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return new AiError("timeout", message, { cause: error });
  }
  return new AiError("network", message, { cause: error });
}

function requestArgs(request: BackendHttpRequest, requestId: string) {
  return {
    requestId,
    url: request.url,
    method: request.method ?? "POST",
    headers: request.headers ?? {},
    body: request.body ?? null,
    proxyUrl: request.proxyUrl?.trim() ? request.proxyUrl.trim() : null,
  };
}

/**
 * 桌面端通过 Rust 发 HTTP；非 Tauri（Vitest / 浏览器预览）明确拒绝真实外网调用，
 * 避免界面层 fetch 跨域，并促使在桌面应用中验证「测试连接」。
 *
 * 空闲超时（§16.3 第 3 条）：每收到一块内容就重新计时；连续 idleTimeoutMs 没有新内容才判超时，
 * 并通过 `ai_http_cancel` 中断后端请求。非流式请求在完整响应到达前收不到任何内容，整段等待都算空闲。
 */
export async function backendHttp(request: BackendHttpRequest): Promise<BackendHttpResponse> {
  if (!isTauriRuntime()) {
    throw new AiError(
      "network",
      "当前不是桌面应用运行时。AI 请求必须由 Rust 后端发出，请使用「npm run tauri dev」启动后再测试连接。",
    );
  }
  if (request.signal?.aborted) throw cancelledError();

  const requestId = createRequestId();
  const idleMs = request.idleTimeoutMs ?? AI_IDLE_TIMEOUT_MS;
  let stopReason: "cancelled" | "timeout" | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let rejectIdle: ((error: AiError) => void) | null = null;

  const cancelBackend = () => {
    // 后端可能尚未注册该 id，Rust 侧会记住提前取消
    invoke<boolean>("ai_http_cancel", { requestId }).catch(() => undefined);
  };
  const clearIdleTimer = () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
  };
  const armIdleTimer = () => {
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      if (stopReason) return;
      stopReason = "timeout";
      cancelBackend();
      rejectIdle?.(idleTimeoutError(idleMs));
    }, idleMs);
  };
  const onAbort = () => {
    if (stopReason) return;
    stopReason = "cancelled";
    clearIdleTimer();
    cancelBackend();
    rejectIdle?.(cancelledError());
  };
  request.signal?.addEventListener("abort", onAbort, { once: true });

  const idle = new Promise<never>((_resolve, reject) => {
    rejectIdle = reject;
  });
  idle.catch(() => undefined);
  armIdleTimer();

  const call = request.onChunk
    ? invokeStream(request, requestId, () => stopReason !== null, armIdleTimer)
    : invoke<BackendHttpResponse>("ai_http_request", requestArgs(request, requestId));
  // 超时后后端仍会以「已取消」结束这次调用，结果已无人等待
  call.catch(() => undefined);

  try {
    const response = await Promise.race([call, idle]);
    if (stopReason === "cancelled") throw cancelledError();
    return response;
  } catch (error) {
    if (stopReason === "timeout") throw idleTimeoutError(idleMs);
    if (stopReason === "cancelled") throw cancelledError();
    throw mapInvokeError(error);
  } finally {
    clearIdleTimer();
    request.signal?.removeEventListener("abort", onAbort);
  }
}

async function invokeStream(
  request: BackendHttpRequest,
  requestId: string,
  isStopped: () => boolean,
  onActivity: () => void,
): Promise<BackendHttpResponse> {
  const channel = new Channel<StreamEvent>();
  let streamError: string | null = null;
  channel.onmessage = (event) => {
    if (isStopped()) return;
    onActivity();
    if (event.type === "chunk") {
      request.onChunk?.(event.data);
    } else if (event.type === "error") {
      streamError = event.data;
    }
  };

  const response = await invoke<BackendHttpResponse>("ai_http_stream", {
    ...requestArgs(request, requestId),
    onEvent: channel,
  });
  if (streamError) throw new AiError("network", streamError);
  return response;
}
