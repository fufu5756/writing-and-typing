import { chat } from "../../ai/chat";
import { checkRequestBudget } from "../../ai/requestBudget";
import { AiError, formatAiErrorMessage, type AiMessage, type AiProviderId } from "../../ai/types";
import { estimateMessagesTokens, estimateTokens } from "../../utils/tokenEstimate";

export type ChatMessageStatus = "streaming" | "done" | "stopped" | "error";

/** 用户随消息附加的图片（已压缩），随对话一起保存 */
export interface ChatImage {
  id: string;
  mimeType: string;
  dataBase64: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: ChatMessageStatus;
  createdAt: string;
  images?: ChatImage[];
  /** 由快捷按钮发出的这一轮（如「全面批改」）；用户消息和对应回复都记上 */
  action?: string;
}

export function chatImageSrc(image: Pick<ChatImage, "mimeType" | "dataBase64">): string {
  return `data:${image.mimeType};base64,${image.dataBase64}`;
}

/** 发送时除文字以外的内容 */
export interface ChatSendExtras {
  images?: ChatImage[];
  action?: string;
}

/** 随用户消息一起保存的附加信息（如发送时所在的小说、章节） */
export type ChatMessageMeta = Record<string, string | null>;

/** 对话的存储方式：小说区和雅思区都写数据库（永久保存）；未传时只放内存 */
export interface ChatPersistence {
  load(): Promise<{ messages: ChatMessage[]; archivedCount: number }>;
  append(message: ChatMessage, meta: ChatMessageMeta): Promise<void>;
  update(id: string, patch: { content?: string; status?: ChatMessageStatus }): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export interface ChatRequestPlan {
  /** 完整的 API 消息（系统提示词、资料、对话、本次提问） */
  messages: AiMessage[];
  /** AI 本次看到的内容范围 */
  label?: string;
  meta?: ChatMessageMeta;
  /** 请求发出后调用（如在编辑器里短暂标出附带的原文） */
  onSent?: () => void;
}

export interface ChatSendEnv {
  provider: AiProviderId;
  model: string;
  apiKey: string;
  baseUrl: string;
  proxyUrl?: string;
  contextLimit: number;
  confirmThreshold: number;
  /** 当前模型能否看图；不能时 buildRequest 不要带图片 */
  supportsImages?: boolean;
  buildRequest: (input: ChatBuildInput) => Promise<ChatRequestPlan>;
  confirm: (message: string) => Promise<boolean>;
  recordUsage: (estimatedTokens: number) => Promise<void>;
  /** 本条消息已加入对话（通过确认之后、回复开始之前）；send 要等回复结束才返回 */
  onAccepted?: () => void;
}

export interface ChatBuildInput {
  text: string;
  history: ChatMessage[];
  contextLimit: number;
  /** 本条消息附加的图片 */
  images: ChatImage[];
  action?: string;
  supportsImages: boolean;
}

export interface ChatTurn {
  user: ChatMessage;
  assistant: ChatMessage;
  plan: ChatRequestPlan;
  requestTokens: number;
}

interface FailedTurn {
  text: string;
  userId: string;
  assistantId: string;
  extras: ChatSendExtras;
}

export interface ChatSessionState {
  loaded: boolean;
  messages: ChatMessage[];
  /** 已归档（不再每次发送）的消息条数 */
  archivedCount: number;
  /** 读取资料、等待确认或正在生成 */
  streaming: boolean;
  error: string | null;
  failedTurn: FailedTurn | null;
  lastRequest: { tokens: number; label?: string } | null;
}

/** 流式回复写入存储的最短间隔 */
const PERSIST_INTERVAL_MS = 1_000;

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRetryable(error: unknown): boolean {
  return (
    error instanceof AiError &&
    (error.code === "timeout" || error.code === "network" || error.code === "proxy")
  );
}

/** 只把完整或停止时保留的回复作为历史发给 AI */
export function historyForRequest(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter(
    (m) => (m.status === "done" || m.status === "stopped") && m.content.trim().length > 0,
  );
}

export function createMemoryPersistence(): ChatPersistence {
  return {
    load: async () => ({ messages: [], archivedCount: 0 }),
    append: async () => undefined,
    update: async () => undefined,
    remove: async () => undefined,
  };
}

/**
 * 一段 AI 对话的运行状态，独立于界面组件：小窗口卸载后回复仍可继续生成并写入存储，
 * 由持有者决定何时取消（例如小说区：只在关闭软件或点「停止」时结束）。
 */
export class ChatSession {
  private state: ChatSessionState = {
    loaded: false,
    messages: [],
    archivedCount: 0,
    streaming: false,
    error: null,
    failedTurn: null,
    lastRequest: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly turnListeners = new Set<(turn: ChatTurn) => void>();
  private abort: AbortController | null = null;
  /** 每次停止加一：读取资料、等待确认期间被停止的请求不再发出 */
  private runId = 0;
  private current: Promise<boolean> | null = null;
  private reloadPending = false;
  private loading: Promise<void> | null = null;

  constructor(private readonly persistence: ChatPersistence = createMemoryPersistence()) {}

  getState = (): ChatSessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onTurnComplete(listener: (turn: ChatTurn) => void): () => void {
    this.turnListeners.add(listener);
    return () => this.turnListeners.delete(listener);
  }

  private set(patch: Partial<ChatSessionState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private setMessages(update: (prev: ChatMessage[]) => ChatMessage[]) {
    this.set({ messages: update(this.state.messages) });
  }

  load(): Promise<void> {
    if (!this.loading) {
      this.loading = this.persistence.load().then(
        ({ messages, archivedCount }) => {
          if (this.state.loaded) return;
          this.set({ loaded: true, messages, archivedCount });
        },
        (error: unknown) => {
          this.loading = null;
          this.set({
            loaded: true,
            error: `读取对话记录失败：${error instanceof Error ? error.message : String(error)}`,
          });
        },
      );
    }
    return this.loading;
  }

  /** 归档后重新读取；正在生成时等这次回复结束再读 */
  async reload(): Promise<void> {
    if (this.state.streaming) {
      this.reloadPending = true;
      return;
    }
    this.reloadPending = false;
    const { messages, archivedCount } = await this.persistence.load();
    if (this.state.streaming) {
      this.reloadPending = true;
      return;
    }
    this.set({ loaded: true, messages, archivedCount });
  }

  stop = (): void => {
    this.runId += 1;
    this.abort?.abort();
    this.abort = null;
    if (this.state.streaming) this.set({ streaming: false });
  };

  /** 停止生成，并等已收到的部分写入对话记录（关闭软件前调用） */
  async stopAndFlush(): Promise<void> {
    const pending = this.current;
    this.stop();
    if (pending) await pending.catch(() => undefined);
  }

  /** 页面隐藏、刷新或关闭时取消请求；返回解除函数 */
  attachPageHide(): () => void {
    window.addEventListener("pagehide", this.stop);
    return () => window.removeEventListener("pagehide", this.stop);
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
    this.turnListeners.clear();
  }

  setError(error: string | null): void {
    this.set({ error });
  }

  setLastRequest(info: { tokens: number; label?: string } | null): void {
    this.set({ lastRequest: info });
  }

  async send(text: string, env: ChatSendEnv, extras: ChatSendExtras = {}): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed || this.state.streaming) return false;
    return this.run(trimmed, historyForRequest(this.state.messages), env, extras);
  }

  /** 超时或网络失败后重试：撤掉失败的这一轮，用同样的问题和之前的对话重新请求 */
  async retry(env: ChatSendEnv): Promise<boolean> {
    const pending = this.state.failedTurn;
    if (!pending || this.state.streaming) return false;
    const ids = [pending.userId, pending.assistantId];
    this.setMessages((prev) => prev.filter((m) => !ids.includes(m.id)));
    await this.persistence.remove(ids).catch(() => undefined);
    return this.run(pending.text, historyForRequest(this.state.messages), env, pending.extras);
  }

  private run(
    text: string,
    history: ChatMessage[],
    env: ChatSendEnv,
    extras: ChatSendExtras,
  ): Promise<boolean> {
    const pending = this.execute(text, history, env, extras);
    this.current = pending;
    void pending.finally(() => {
      if (this.current === pending) this.current = null;
    });
    return pending;
  }

  private async execute(
    text: string,
    history: ChatMessage[],
    env: ChatSendEnv,
    extras: ChatSendExtras,
  ): Promise<boolean> {
    const images = extras.images ?? [];
    if (!env.apiKey.trim()) {
      this.set({ error: "尚未配置 API Key" });
      return false;
    }
    this.set({ error: null, failedTurn: null, streaming: true });
    const runId = ++this.runId;
    const stillWanted = () => this.runId === runId;

    let plan: ChatRequestPlan;
    try {
      plan = await env.buildRequest({
        text,
        history,
        contextLimit: env.contextLimit,
        images,
        action: extras.action,
        supportsImages: env.supportsImages ?? false,
      });
    } catch (error) {
      if (!stillWanted()) return false;
      this.set({
        streaming: false,
        error: `读取资料失败：${error instanceof Error ? error.message : String(error)}`,
      });
      return false;
    }
    if (!stillWanted()) return false;

    const requestTokens = estimateMessagesTokens(plan.messages);
    this.set({ lastRequest: { tokens: requestTokens, label: plan.label } });
    const budget = checkRequestBudget({
      estimatedTokens: requestTokens,
      confirmThreshold: env.confirmThreshold,
      contextLimit: env.contextLimit,
    });
    if (budget.needsConfirm) {
      const ok = await env.confirm(budget.message);
      if (!ok || !stillWanted()) {
        if (stillWanted()) this.set({ streaming: false });
        return false;
      }
    }

    const now = new Date().toISOString();
    const user: ChatMessage = {
      id: uid(),
      role: "user",
      content: text,
      status: "done",
      createdAt: now,
      ...(images.length > 0 ? { images } : {}),
      ...(extras.action ? { action: extras.action } : {}),
    };
    const assistant: ChatMessage = {
      id: uid(),
      role: "assistant",
      content: "",
      status: "streaming",
      createdAt: new Date(Date.now() + 1).toISOString(),
      ...(extras.action ? { action: extras.action } : {}),
    };
    const meta: ChatMessageMeta = { provider: env.provider, model: env.model, ...plan.meta };
    this.setMessages((prev) => [...prev, user, assistant]);
    env.onAccepted?.();
    try {
      await this.persistence.append(user, meta);
      await this.persistence.append(assistant, meta);
    } catch (error) {
      console.warn("[ai-chat] 保存对话失败", error);
    }

    const controller = new AbortController();
    this.abort = controller;
    let reply = "";
    let lastPersist = Date.now();
    let status: ChatMessageStatus = "done";
    plan.onSent?.();

    try {
      await chat({
        provider: env.provider,
        model: env.model,
        apiKey: env.apiKey,
        baseUrl: env.baseUrl,
        messages: plan.messages,
        options: {
          signal: controller.signal,
          proxyUrl: env.proxyUrl,
          onChunk: (chunk) => {
            if (controller.signal.aborted) return;
            reply += chunk;
            this.setMessages((prev) =>
              prev.map((m) => (m.id === assistant.id ? { ...m, content: reply } : m)),
            );
            if (Date.now() - lastPersist >= PERSIST_INTERVAL_MS) {
              lastPersist = Date.now();
              void this.persistence.update(assistant.id, { content: reply }).catch(() => undefined);
            }
          },
        },
      });
    } catch (error) {
      if (error instanceof AiError && error.code === "cancelled") {
        status = "stopped";
      } else {
        status = "error";
        this.set({
          error: formatAiErrorMessage(error),
          failedTurn: isRetryable(error)
            ? { text, userId: user.id, assistantId: assistant.id, extras }
            : null,
        });
      }
    }

    const finished: ChatMessage = { ...assistant, content: reply, status };
    if (status === "stopped" && !reply) {
      // 停止时什么都没生成：移除空白回复
      this.setMessages((prev) => prev.filter((m) => m.id !== assistant.id));
      await this.persistence.remove([assistant.id]).catch(() => undefined);
    } else {
      this.setMessages((prev) => prev.map((m) => (m.id === assistant.id ? finished : m)));
      await this.persistence
        .update(assistant.id, { content: reply, status })
        .catch((error: unknown) => console.warn("[ai-chat] 保存回复失败", error));
    }
    // 停止后可能已经开始了新请求，旧请求结束时不能复位新请求的状态
    if (this.abort === controller) {
      this.abort = null;
      this.set({ streaming: false });
      if (this.reloadPending) void this.reload().catch(() => undefined);
    }
    void env.recordUsage(requestTokens + estimateTokens(reply)).catch(() => undefined);
    if (status !== "error" && reply) {
      const turn: ChatTurn = { user, assistant: finished, plan, requestTokens };
      for (const listener of this.turnListeners) {
        try {
          listener(turn);
        } catch (error) {
          console.warn("[ai-chat] 对话完成后的处理失败", error);
        }
      }
    }
    return true;
  }
}
