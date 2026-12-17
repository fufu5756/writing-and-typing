import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router-dom";
import { getProviderAdapter } from "../../ai/providers";
import type { AiProviderId } from "../../ai/types";
import { contextLimitOf } from "../../ai/background";
import { modelSupportsImages } from "../../ai/vision";
import { AI_WINDOW_AUTOSCROLL_SLACK_PX, PRESET_MODEL_CONTEXT_LIMITS } from "../../constants";
import { useSettingsStore } from "../../settings/settingsStore";
import { estimateMessagesTokens } from "../../utils/tokenEstimate";
import { Button } from "../Button";
import { confirmDialog, showToast } from "../feedback/feedbackStore";
import {
  ChatSession,
  chatImageSrc,
  historyForRequest,
  type ChatImage,
  type ChatMessage,
  type ChatRequestPlan,
  type ChatSendEnv,
} from "./chatSession";
import {
  clampLayout,
  DEFAULT_AI_WINDOW_LAYOUT,
  movedLayout,
  resizedLayout,
  type AiWindowLayout,
} from "./layout";

export interface AiChatWindowConfig {
  /** 系统提示词（未提供 buildRequest 时使用） */
  systemPrompt: string;
  /** 组装本次请求；缺省为「系统提示词 + 对话 + 本次提问」 */
  buildRequest?: ChatSendEnv["buildRequest"];
  /** 估算上下文用量（打开、previewVersion 变化、聚焦输入框时调用） */
  preview?: (input: {
    history: ChatMessage[];
    contextLimit: number;
    supportsImages: boolean;
  }) => Promise<{ tokens: number; label?: string }>;
  previewVersion?: string;
  /** 未配置 Key 时的说明 */
  emptyKeyHint?: string;
  title?: string;
}

/** 输入框上方的快捷按钮（如雅思「全面批改」）：按下即发送 text，并把 id 记在这一轮上 */
export interface AiQuickAction {
  id: string;
  label: string;
  text: string;
  title?: string;
  /** 返回提示文字时不发送，只显示提示（如作文为空时「请先写作文」） */
  check?: () => string | null;
}

export interface AiImageInput {
  /** 压缩并转成可发送的图片；失败时抛出中文原因 */
  prepare: (file: Blob) => Promise<ChatImage>;
  maxPerMessage: number;
}

/** 只附图片、没写文字时发送的内容 */
const IMAGE_ONLY_TEXT = "请看我附加的图片。";

interface AiChatWindowProps {
  config: AiChatWindowConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 由模块持有的对话：小窗口卸载后仍继续；不传时小窗口自建，卸载即取消 */
  session?: ChatSession;
  /** 初始位置和大小；拖动或改大小结束后通过 onLayoutChange 交给模块保存 */
  layout?: AiWindowLayout;
  onLayoutChange?: (layout: AiWindowLayout) => void;
  /** 模块自己的选项（如 AI 可见范围），显示在输入框上方 */
  toolbar?: ReactNode;
  /** 输入框正上方的一行说明（如「AI 当前关注」） */
  focusLine?: ReactNode;
  /** 消息列表末尾的提示（如「已记住……」） */
  notices?: ReactNode;
  headerActions?: ReactNode;
  footerActions?: ReactNode;
  /** 每条已完成消息下方的额外按钮 */
  messageActions?: (message: ChatMessage) => ReactNode;
  /** 消息列表开头的说明（如已归档条数） */
  listHeader?: ReactNode;
  /** 外部请求聚焦输入框并（在输入框为空时）填入文字 */
  inputRequest?: { text: string; nonce: number } | null;
  quickActions?: AiQuickAction[];
  /** 允许附加图片（粘贴截图或选择本地图片） */
  imageInput?: AiImageInput;
}

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

function isToggleShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === "a"
  );
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

/**
 * 通用 AI 小窗口（计划书 §5.5.1 / §12.2）：小说区 / 雅思区通过不同 config 复用。
 * 开关（含 Ctrl/Cmd+Shift+A）、拖动、改大小、模型切换、流式输出、停止、超时重试、
 * 发送前估算 token 并在内容较多时确认（§16.3）。AI 回复只显示在这里，不直接改正文。
 */
export function AiChatWindow({
  config,
  open,
  onOpenChange,
  session: externalSession,
  layout: initialLayout,
  onLayoutChange,
  toolbar,
  focusLine,
  notices,
  headerActions,
  footerActions,
  messageActions,
  listHeader,
  inputRequest,
  quickActions,
  imageInput,
}: AiChatWindowProps) {
  const settings = useSettingsStore((s) => s.settings);
  const recordAiUsage = useSettingsStore((s) => s.recordAiUsage);
  const [ownSession] = useState(() => (externalSession ? null : new ChatSession()));
  const session = externalSession ?? ownSession!;
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { messages, streaming, error, failedTurn } = state;
  const [provider, setProvider] = useState<AiProviderId>(settings.defaultProvider);
  const [input, setInput] = useState("");
  const [layout, setLayout] = useState<AiWindowLayout>(() =>
    clampLayout(initialLayout ?? DEFAULT_AI_WINDOW_LAYOUT, viewport()),
  );
  const [preview, setPreview] = useState<{ tokens: number; label?: string } | null>(null);
  const [pendingImages, setPendingImages] = useState<ChatImage[]>([]);
  const [preparingImages, setPreparingImages] = useState(0);
  const [enlarged, setEnlarged] = useState<ChatImage | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const gestureRef = useRef<{ x: number; y: number; start: AiWindowLayout } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const openRef = useRef(open);
  openRef.current = open;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    void session.load();
  }, [session]);

  // 自建的对话：小窗口卸载或页面隐藏 / 刷新时取消请求
  useEffect(() => {
    if (!ownSession) return;
    const detach = ownSession.attachPageHide();
    return () => {
      detach();
      ownSession.stop();
    };
  }, [ownSession]);

  const configuredProviders = useMemo(() => {
    return (Object.keys(settings.providers) as AiProviderId[]).filter(
      (id) => settings.providers[id].apiKey.trim().length > 0,
    );
  }, [settings.providers]);

  const activeProvider = configuredProviders.includes(provider)
    ? provider
    : (configuredProviders[0] ?? settings.defaultProvider);
  const providerSettings = settings.providers[activeProvider];
  const hasKey = Boolean(providerSettings.apiKey.trim());
  const contextLimit = contextLimitOf(providerSettings);
  const supportsImages = modelSupportsImages(activeProvider, providerSettings);

  const estimatedTokens = useMemo(() => {
    const base =
      preview?.tokens ??
      estimateMessagesTokens([
        { content: config.systemPrompt },
        ...historyForRequest(messages).map((m) => ({ content: m.content })),
      ]);
    return base + estimateMessagesTokens([{ content: input, images: pendingImages }]);
  }, [config.systemPrompt, messages, input, preview, pendingImages]);

  const refreshPreview = useCallback(async () => {
    if (!config.preview) return;
    try {
      const history = historyForRequest(session.getState().messages);
      setPreview(await config.preview({ history, contextLimit, supportsImages }));
    } catch {
      setPreview(null);
    }
    // config.preview 每次渲染都是新函数；以 previewVersion 判断范围是否变化
  }, [config.previewVersion, contextLimit, supportsImages, session]); // eslint-disable-line react-hooks/exhaustive-deps

  // 生成中不刷新；但回复途中重新挂载（离开再回来）时还没有预估，要补算一次
  const previewedOnce = useRef(false);
  useEffect(() => {
    if (!open || (streaming && previewedOnce.current)) return;
    previewedOnce.current = true;
    void refreshPreview();
  }, [open, streaming, refreshPreview, state.archivedCount]);

  // Ctrl/Cmd + Shift + A 只用于打开 / 关闭 AI 小窗口（§5.4、§14）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || !isToggleShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      onOpenChangeRef.current(!openRef.current);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    const onResize = () => setLayout((current) => clampLayout(current, viewport()));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list && stickToBottomRef.current) list.scrollTop = list.scrollHeight;
  }, [messages, error, open, notices]);

  useEffect(() => {
    if (!inputRequest || !open) return;
    setInput((current) => (current.trim() ? current : inputRequest.text));
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [inputRequest, open]);

  const onListScroll = () => {
    const list = listRef.current;
    if (!list) return;
    stickToBottomRef.current =
      list.scrollHeight - list.scrollTop - list.clientHeight < AI_WINDOW_AUTOSCROLL_SLACK_PX;
  };

  const startGesture = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    // 阻止拖动时选中页面文字
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    gestureRef.current = { x: event.clientX, y: event.clientY, start: layoutRef.current };
  };

  const moveGesture = (
    event: ReactPointerEvent<HTMLElement>,
    apply: (start: AiWindowLayout, dx: number, dy: number) => AiWindowLayout,
  ) => {
    const gesture = gestureRef.current;
    if (!gesture || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const next = apply(gesture.start, event.clientX - gesture.x, event.clientY - gesture.y);
    setLayout(clampLayout(next, viewport()));
  };

  const endGesture = (event: ReactPointerEvent<HTMLElement>) => {
    if (!gestureRef.current) return;
    gestureRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onLayoutChange?.(layoutRef.current);
  };

  const sendEnv = (): ChatSendEnv => ({
    provider: activeProvider,
    model: providerSettings.model,
    apiKey: providerSettings.apiKey,
    baseUrl: providerSettings.baseUrl,
    proxyUrl: settings.customProxyUrl || undefined,
    contextLimit,
    confirmThreshold: settings.largeRequestTokenConfirm,
    supportsImages,
    buildRequest:
      config.buildRequest ??
      (async ({ text, history }): Promise<ChatRequestPlan> => ({
        messages: [
          { role: "system", content: config.systemPrompt },
          ...history.map((m) => ({ role: m.role, content: m.content })),
          { role: "user", content: text },
        ],
      })),
    confirm: (message) => confirmDialog({ title: "确认发送？", message, confirmLabel: "仍要发送" }),
    recordUsage: recordAiUsage,
  });

  const sendWith = async (text: string, action?: string) => {
    if (streaming) return;
    const images = pendingImages;
    if (images.length > 0 && !supportsImages) {
      session.setError(
        `当前模型（${getProviderAdapter(activeProvider).displayName} · ${providerSettings.model || "未填写"}）不支持看图，` +
          "看不到你附加的图片。请在右上角换一个支持看图的服务商（如 Gemini），或在设置页把这个模型标为支持看图。",
      );
      return;
    }
    stickToBottomRef.current = true;
    const onAccepted = () => {
      setInput("");
      setPendingImages([]);
    };
    await session.send(text, { ...sendEnv(), onAccepted }, { images, action });
  };

  const send = async () => {
    const text = input.trim() || (pendingImages.length > 0 ? IMAGE_ONLY_TEXT : "");
    if (!text) return;
    await sendWith(text);
  };

  const runQuickAction = async (action: AiQuickAction) => {
    if (streaming) return;
    const blocked = action.check?.();
    if (blocked) {
      session.setError(blocked);
      return;
    }
    // 输入框里写了补充要求时一起发出
    const extra = input.trim();
    await sendWith(extra ? `${action.text}\n\n补充要求：${extra}` : action.text, action.id);
  };

  const addImages = async (files: Blob[]) => {
    if (!imageInput || files.length === 0) return;
    const room = imageInput.maxPerMessage - pendingImages.length;
    if (room <= 0) {
      showToast(`每条消息最多附加 ${imageInput.maxPerMessage} 张图片`, "error");
      return;
    }
    if (files.length > room) {
      showToast(`每条消息最多附加 ${imageInput.maxPerMessage} 张图片，多出的已忽略`, "error");
    }
    setPreparingImages((n) => n + Math.min(room, files.length));
    for (const file of files.slice(0, room)) {
      try {
        const image = await imageInput.prepare(file);
        setPendingImages((current) =>
          current.length >= imageInput.maxPerMessage ? current : [...current, image],
        );
      } catch (err) {
        showToast(`无法附加图片：${err instanceof Error ? err.message : String(err)}`, "error");
      } finally {
        setPreparingImages((n) => n - 1);
      }
    }
  };

  const onPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (!imageInput) return;
    const data = event.clipboardData;
    const files = [...data.items]
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length > 0) {
      event.preventDefault();
      void addImages(files);
      return;
    }
    // Linux 的 WebKitGTK 粘贴纯图片剪贴板时事件里什么都没有，只能用异步剪贴板接口读
    if (data.types.length === 0) void pasteFromAsyncClipboard();
  };

  const pasteFromAsyncClipboard = async () => {
    if (typeof navigator.clipboard?.read !== "function") return;
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        files.push(new File([blob], `pasted.${type.slice("image/".length)}`, { type }));
      }
      if (files.length > 0) await addImages(files);
    } catch (err) {
      console.warn("[ai-chat] 读取剪贴板图片失败", err);
    }
  };

  const retry = () => {
    stickToBottomRef.current = true;
    void session.retry(sendEnv());
  };

  const copyMessage = async (content: string) => {
    try {
      await copyText(content);
      showToast("已复制", "success");
    } catch (err) {
      showToast(`复制失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        className={`ai-fab ${streaming ? "ai-fab-busy" : ""}`}
        aria-label="打开 AI 助手"
        title={
          streaming
            ? "AI 正在回复（Ctrl/Cmd + Shift + A 打开）"
            : "打开 AI 助手（Ctrl/Cmd + Shift + A）"
        }
        onClick={() => onOpenChange(true)}
      >
        AI
      </button>
    );
  }

  const lastMessageId = messages.at(-1)?.id;
  const label = streaming
    ? (state.lastRequest?.label ?? preview?.label)
    : (preview?.label ?? state.lastRequest?.label);

  return (
    <div
      className="ai-window"
      role="dialog"
      aria-label={config.title ?? "AI 助手"}
      style={{
        right: layout.right,
        bottom: layout.bottom,
        width: layout.width,
        height: layout.height,
      }}
    >
      <div
        className="ai-window-resize"
        aria-label="拖动调整大小"
        title="拖动调整大小"
        onPointerDown={startGesture}
        onPointerMove={(e) => moveGesture(e, resizedLayout)}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
      />
      <div
        className="ai-window-header"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("select,button")) return;
          startGesture(e);
        }}
        onPointerMove={(e) => moveGesture(e, movedLayout)}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
      >
        <strong>{config.title ?? "AI 助手"}</strong>
        <div className="ai-window-header-actions">
          {headerActions}
          <select
            aria-label="选择模型服务商"
            value={activeProvider}
            onChange={(e) => setProvider(e.target.value as AiProviderId)}
          >
            {(configuredProviders.length > 0 ? configuredProviders : [activeProvider]).map((id) => (
              <option key={id} value={id}>
                {getProviderAdapter(id).displayName}
                {settings.providers[id].apiKey.trim() ? "" : "（未配置）"}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-ghost"
            title="收起（Ctrl/Cmd + Shift + A）"
            onClick={() => onOpenChange(false)}
          >
            收起
          </button>
        </div>
      </div>

      <div className="ai-window-meta">
        <span>模型：{providerSettings.model || "未填写"}</span>
        <span>
          上下文约 {estimatedTokens.toLocaleString()} / {contextLimit.toLocaleString()} tokens
          {!providerSettings.contextLimit && !PRESET_MODEL_CONTEXT_LIMITS[providerSettings.model]
            ? "（默认估计值）"
            : ""}
        </span>
        {label ? <span className="ai-window-scope">{label}</span> : null}
      </div>

      <div className="ai-window-messages" ref={listRef} onScroll={onListScroll}>
        {!hasKey ? (
          <div className="ai-empty-key">
            <p>{config.emptyKeyHint ?? "尚未配置 API Key"}</p>
            <Link to="/settings" className="btn btn-primary">
              前往设置
            </Link>
          </div>
        ) : null}
        {listHeader}
        {!state.loaded ? <p className="ai-window-hint">正在读取对话记录…</p> : null}
        {messages.map((m) => {
          const generating = m.status === "streaming" || (streaming && m.id === lastMessageId);
          return (
            <div key={m.id} className={`ai-msg ai-msg-${m.role}`}>
              {m.role === "assistant" ? (
                <ReactMarkdown>{m.content || (generating ? "…" : "")}</ReactMarkdown>
              ) : (
                <p>{m.content}</p>
              )}
              {m.images?.length ? (
                <div className="ai-msg-images">
                  {m.images.map((image) => (
                    <button
                      key={image.id}
                      type="button"
                      className="ai-msg-image"
                      title="查看大图"
                      onClick={() => setEnlarged(image)}
                    >
                      <img src={chatImageSrc(image)} alt="附加的图片" />
                    </button>
                  ))}
                </div>
              ) : null}
              {m.status === "stopped" ? <span className="ai-msg-note">（已停止）</span> : null}
              {m.content && !generating ? (
                <div className="ai-msg-actions">
                  {m.role === "assistant" ? (
                    <button
                      type="button"
                      className="ai-msg-action"
                      onClick={() => void copyMessage(m.content)}
                    >
                      复制
                    </button>
                  ) : null}
                  {messageActions?.(m)}
                </div>
              ) : null}
            </div>
          );
        })}
        {error ? (
          <div className="ai-error" role="alert">
            <span>{error}</span>
            {failedTurn && !streaming ? (
              <Button variant="ghost" onClick={retry}>
                重试
              </Button>
            ) : null}
          </div>
        ) : null}
        {notices}
      </div>

      <div className="ai-window-input">
        {toolbar ? <div className="ai-window-toolbar">{toolbar}</div> : null}
        {quickActions?.length ? (
          <div className="ai-quick-actions">
            {quickActions.map((action) => (
              <button
                key={action.id}
                type="button"
                className="ai-quick-action"
                title={action.title ?? action.text}
                disabled={!hasKey || streaming}
                onClick={() => void runQuickAction(action)}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
        {focusLine ? <div className="ai-window-focus">{focusLine}</div> : null}
        {pendingImages.length > 0 || preparingImages > 0 ? (
          <div className="ai-pending-images">
            {pendingImages.map((image) => (
              <div key={image.id} className="ai-pending-image">
                <img src={chatImageSrc(image)} alt="待发送的图片" />
                <button
                  type="button"
                  aria-label="移除这张图片"
                  title="移除"
                  onClick={() =>
                    setPendingImages((current) => current.filter((i) => i.id !== image.id))
                  }
                >
                  ×
                </button>
              </div>
            ))}
            {preparingImages > 0 ? <span className="ai-window-hint">正在压缩图片…</span> : null}
            {!supportsImages ? (
              <span className="ai-image-warning" role="note">
                当前模型不支持看图，发送前请换一个支持看图的模型
              </span>
            ) : null}
          </div>
        ) : null}
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={() => void refreshPreview()}
          placeholder="输入消息…（Enter 发送，Shift + Enter 换行）"
          rows={3}
          disabled={!hasKey || streaming}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="ai-window-input-actions">
          {streaming ? (
            <Button variant="danger" onClick={session.stop}>
              停止
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => void send()}
              disabled={!hasKey || preparingImages > 0}
            >
              发送
            </Button>
          )}
          {imageInput ? (
            <>
              <Button
                variant="ghost"
                disabled={!hasKey || streaming}
                title="附加图片（也可以直接在输入框里粘贴截图）"
                onClick={() => fileInputRef.current?.click()}
              >
                附加图片
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                aria-label="选择图片"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  void addImages(files);
                }}
              />
            </>
          ) : null}
          {footerActions}
        </div>
      </div>
      {enlarged ? (
        <div
          className="ai-image-viewer"
          role="dialog"
          aria-label="查看图片"
          onClick={() => setEnlarged(null)}
        >
          <img src={chatImageSrc(enlarged)} alt="附加的图片（大图）" />
          <span>点击任意处关闭</span>
        </div>
      ) : null}
    </div>
  );
}
