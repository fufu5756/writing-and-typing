import { registerBeforeClose } from "../../utils/closeGuard";
import { ChatSession, type ChatPersistence, type ChatTurn } from "./chatSession";

/** 关闭软件时最多等这么久把已生成的部分写进对话 */
export const CLOSE_FLUSH_TIMEOUT_MS = 3000;

export interface ChatSessionRegistryOptions {
  /** 每段对话（如每篇作文）自己的存储 */
  createPersistence: (key: string) => ChatPersistence;
  /** 某段对话一轮回复完成后调用（key 是这段对话自己的，不是当前打开的） */
  onTurnComplete?: (key: string, turn: ChatTurn) => void;
  /** 关闭软件时在 closeGuard 里的顺序 */
  closeOrder?: number;
  /** 关闭软件前先执行（如中止后台任务） */
  beforeClose?: () => void;
}

/**
 * 按 key 保存多段 AI 对话（例如雅思区每篇作文一段）。对话放在这里而不是组件里：
 * 离开页面、切换到另一段对话、收起小窗口都不会中断正在生成的回复，回复继续写进它自己的对话；
 * 只有关闭软件（先停止并写入已生成的部分）或在那段对话里点「停止」才结束。
 */
export class ChatSessionRegistry {
  private readonly sessions = new Map<string, ChatSession>();
  private readonly unsubscribers = new Map<string, () => void>();
  private readonly listeners = new Set<() => void>();
  private streamingKeys: readonly string[] = [];
  private uninstall: (() => void) | null = null;

  constructor(private readonly options: ChatSessionRegistryOptions) {}

  get(key: string): ChatSession {
    const existing = this.sessions.get(key);
    if (existing) return existing;
    this.install();
    const session = new ChatSession(this.options.createPersistence(key));
    this.sessions.set(key, session);
    const onTurn = this.options.onTurnComplete;
    const offTurn = onTurn ? session.onTurnComplete((turn) => onTurn(key, turn)) : () => undefined;
    const offState = session.subscribe(() => this.refreshStreaming());
    this.unsubscribers.set(key, () => {
      offTurn();
      offState();
    });
    return session;
  }

  has(key: string): boolean {
    return this.sessions.has(key);
  }

  /** 正在读取资料或生成回复的对话 */
  getStreamingKeys = (): readonly string[] => this.streamingKeys;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** 停止全部对话，并等已收到的部分写入各自的对话记录 */
  async stopAndFlushAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((s) => s.stopAndFlush()));
  }

  /** 对话被彻底删除时调用：停止并丢弃这段对话 */
  discard(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    this.unsubscribers.get(key)?.();
    this.unsubscribers.delete(key);
    session.dispose();
    this.sessions.delete(key);
    this.refreshStreaming();
  }

  disposeAll(): void {
    for (const key of [...this.sessions.keys()]) this.discard(key);
    this.uninstall?.();
    this.uninstall = null;
  }

  private refreshStreaming() {
    const next = [...this.sessions.entries()]
      .filter(([, s]) => s.getState().streaming)
      .map(([key]) => key);
    const same =
      next.length === this.streamingKeys.length &&
      next.every((key, i) => key === this.streamingKeys[i]);
    if (same) return;
    this.streamingKeys = next;
    for (const listener of this.listeners) listener();
  }

  private install() {
    if (this.uninstall) return;
    // 浏览器里刷新 / 关闭页面：同步停止（已生成的部分每秒写一次库）
    const onPageHide = () => {
      for (const session of this.sessions.values()) session.stop();
    };
    window.addEventListener("pagehide", onPageHide);
    const unregister = registerBeforeClose(async () => {
      this.options.beforeClose?.();
      await Promise.race([
        this.stopAndFlushAll(),
        new Promise((resolve) => setTimeout(resolve, CLOSE_FLUSH_TIMEOUT_MS)),
      ]);
      return true;
    }, this.options.closeOrder ?? 0);
    this.uninstall = () => {
      window.removeEventListener("pagehide", onPageHide);
      unregister();
    };
  }
}
