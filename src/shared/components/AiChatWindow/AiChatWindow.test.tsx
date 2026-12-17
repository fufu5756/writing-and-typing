// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest } from "../../ai/types";
import { AiError } from "../../ai/types";
import { useSettingsStore } from "../../settings/settingsStore";
import { createDefaultSettings } from "../../settings/types";
import { useFeedbackStore } from "../feedback/feedbackStore";
import type { AiChatWindowConfig, AiImageInput, AiQuickAction } from "./AiChatWindow";
import { ChatSession, type ChatBuildInput } from "./chatSession";

const chatMock = vi.hoisted(() => ({
  calls: [] as ChatRequest[],
  next: [] as Array<(request: ChatRequest) => Promise<{ content: string }>>,
}));

vi.mock("../../ai/chat", () => ({
  chat: (request: ChatRequest) => {
    chatMock.calls.push(request);
    const impl = chatMock.next.shift();
    return impl ? impl(request) : new Promise(() => undefined);
  },
}));

import { AiChatWindow } from "./AiChatWindow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 一直挂起直到被 abort，模拟进行中的流式请求 */
function pendingUntilAborted(request: ChatRequest): Promise<{ content: string }> {
  return new Promise((_resolve, reject) => {
    request.options?.signal?.addEventListener("abort", () =>
      reject(new AiError("cancelled", "请求已取消")),
    );
  });
}

let container: HTMLDivElement;
let root: Root;

let recordAiUsage: ReturnType<typeof vi.fn>;

function render(
  open = true,
  config: AiChatWindowConfig = { systemPrompt: "sys" },
  onOpenChange: (open: boolean) => void = () => undefined,
  session?: ChatSession,
) {
  act(() => {
    root.render(
      <MemoryRouter>
        <AiChatWindow config={config} open={open} onOpenChange={onOpenChange} session={session} />
      </MemoryRouter>,
    );
  });
}

async function typeAndSend(text: string) {
  const textarea = container.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    buttonByText("发送").click();
  });
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw new Error(`button ${text} not found`);
  return button;
}

describe("AiChatWindow", () => {
  beforeEach(() => {
    chatMock.calls.length = 0;
    chatMock.next.length = 0;
    const settings = createDefaultSettings();
    settings.defaultProvider = "deepseek";
    settings.providers.deepseek.apiKey = "sk-test";
    recordAiUsage = vi.fn(async () => undefined);
    useSettingsStore.setState({ settings, loaded: true, recordAiUsage });
    useFeedbackStore.setState({ dialog: null, toasts: [] });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("cancels its own in-flight request when the window unmounts (no module-owned session)", async () => {
    chatMock.next.push(pendingUntilAborted);
    render();
    await typeAndSend("你好");
    const signal = chatMock.calls[0]?.options?.signal;
    expect(signal?.aborted).toBe(false);

    act(() => root.unmount());
    expect(signal?.aborted).toBe(true);
    root = createRoot(container);
  });

  it("clears the input as soon as the message is sent, not when the reply ends", async () => {
    chatMock.next.push(pendingUntilAborted);
    render();
    await typeAndSend("你好");
    expect(chatMock.calls).toHaveLength(1);
    expect(container.querySelector("textarea")!.value).toBe("");
    expect(container.querySelector(".ai-msg-user")?.textContent).toContain("你好");
  });

  it("cancels the in-flight request when the page is hidden or reloaded", async () => {
    chatMock.next.push(pendingUntilAborted);
    render();
    await typeAndSend("你好");
    const signal = chatMock.calls[0]?.options?.signal;
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(signal?.aborted).toBe(true);
  });

  it("keeps a module-owned session generating after the window unmounts", async () => {
    let finish: (() => void) | null = null;
    chatMock.next.push(
      (request) =>
        new Promise((resolve) => {
          finish = () => {
            request.options?.onChunk?.("离开页面后写完的回复");
            resolve({ content: "离开页面后写完的回复" });
          };
        }),
    );
    const session = new ChatSession();
    render(true, { systemPrompt: "sys" }, () => undefined, session);
    await typeAndSend("你好");
    const signal = chatMock.calls[0]?.options?.signal;

    act(() => root.unmount());
    expect(signal?.aborted).toBe(false);
    expect(session.getState().streaming).toBe(true);

    await act(async () => finish!());
    expect(session.getState().streaming).toBe(false);
    expect(session.getState().messages.at(-1)?.content).toBe("离开页面后写完的回复");

    root = createRoot(container);
    render(true, { systemPrompt: "sys" }, () => undefined, session);
    expect(container.querySelector(".ai-msg-assistant")?.textContent).toContain(
      "离开页面后写完的回复",
    );
  });

  it("shows the generating state when remounted while a module-owned reply is still streaming", async () => {
    chatMock.next.push(async (request) => {
      request.options?.onChunk?.("写到一半");
      return pendingUntilAborted(request);
    });
    const session = new ChatSession();
    const preview = vi.fn(async () => ({ tokens: 12345, label: "全文原文" }));
    const config: AiChatWindowConfig = { systemPrompt: "sys", preview };
    render(true, config, () => undefined, session);
    await typeAndSend("你好");
    act(() => root.unmount());
    root = createRoot(container);
    preview.mockClear();
    await act(async () => render(true, config, () => undefined, session));
    expect(container.querySelector(".ai-msg-assistant")?.textContent).toContain("写到一半");
    expect(preview).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".ai-window-meta")?.textContent).toContain("12,345");
    expect(buttonByText("停止")).toBeTruthy();
    await act(async () => buttonByText("停止").click());
    expect(chatMock.calls[0]?.options?.signal?.aborted).toBe(true);
    expect(container.querySelector(".ai-msg-note")?.textContent).toContain("已停止");
  });

  it("collapsing the window does not cancel the request", async () => {
    chatMock.next.push(pendingUntilAborted);
    render();
    await typeAndSend("你好");
    render(false);
    expect(chatMock.calls[0]?.options?.signal?.aborted).toBe(false);
  });

  it("shows a timeout with a retry button that resends the same question once", async () => {
    chatMock.next.push(async () => {
      throw new AiError("timeout", "连续 60 秒没有收到新内容");
    });
    render();
    await typeAndSend("续写下一段");
    expect(container.querySelector(".ai-error")?.textContent).toContain("超时");

    chatMock.next.push(async (request) => {
      request.options?.onChunk?.("好的");
      return { content: "好的" };
    });
    await act(async () => {
      buttonByText("重试").click();
    });

    expect(chatMock.calls).toHaveLength(2);
    const userTurns = chatMock.calls[1]!.messages.filter((m) => m.role === "user");
    expect(userTurns.map((m) => m.content)).toEqual(["续写下一段"]);
    expect(container.querySelector(".ai-error")).toBeNull();
    const shownUsers = [...container.querySelectorAll(".ai-msg-user")].map((el) => el.textContent);
    expect(shownUsers).toEqual(["续写下一段"]);
    expect(container.querySelector(".ai-msg-assistant")?.textContent).toContain("好的");
  });

  it("sends the request the module builds and shows its label", async () => {
    chatMock.next.push(async (request) => {
      request.options?.onChunk?.("林雨是主角。");
      return { content: "林雨是主角。" };
    });
    const buildRequest = vi.fn(async ({ text }: { text: string }) => ({
      messages: [
        { role: "system" as const, content: "sys" },
        { role: "system" as const, content: "【作者的小说资料】林雨推开了门。" },
        { role: "user" as const, content: text },
      ],
      label: "当前小说全文 + 其他小说摘要",
    }));
    render(true, { systemPrompt: "sys", buildRequest });
    await typeAndSend("林雨是谁？");

    const sent = chatMock.calls[0]!.messages;
    expect(sent.map((m) => m.role)).toEqual(["system", "system", "user"]);
    expect(sent[1]!.content).toContain("林雨推开了门。");
    expect(sent[2]!.content).toBe("林雨是谁？");
    expect(container.querySelector(".ai-window-scope")?.textContent).toContain(
      "当前小说全文 + 其他小说摘要",
    );
    expect(recordAiUsage).toHaveBeenCalledTimes(1);
    expect(recordAiUsage.mock.calls[0]![0]).toBeGreaterThan(0);
  });

  it("asks before sending a large request and does not send when cancelled", async () => {
    const settings = useSettingsStore.getState().settings;
    useSettingsStore.setState({ settings: { ...settings, largeRequestTokenConfirm: 10 } });
    render();
    await typeAndSend("这是一段比较长的问题，用来超过很小的确认阈值。");
    const dialog = useFeedbackStore.getState().dialog;
    expect(dialog?.kind).toBe("confirm");
    await act(async () => useFeedbackStore.getState().closeDialog(false));
    expect(chatMock.calls).toHaveLength(0);
    expect(container.querySelector("textarea")!.value).toContain("比较长的问题");

    chatMock.next.push(async () => ({ content: "" }));
    await act(async () => buttonByText("发送").click());
    await act(async () => useFeedbackStore.getState().closeDialog(true));
    expect(chatMock.calls).toHaveLength(1);
  });

  it("does not send if stopped while waiting for the confirmation", async () => {
    const settings = useSettingsStore.getState().settings;
    useSettingsStore.setState({ settings: { ...settings, largeRequestTokenConfirm: 10 } });
    render();
    await typeAndSend("这是一段比较长的问题，用来超过很小的确认阈值。");
    await act(async () => buttonByText("停止").click());
    await act(async () => useFeedbackStore.getState().closeDialog(true));
    expect(chatMock.calls).toHaveLength(0);
  });

  it("toggles with Ctrl/Cmd + Shift + A", () => {
    const onOpenChange = vi.fn();
    render(false, { systemPrompt: "sys" }, onOpenChange);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "A", ctrlKey: true, shiftKey: true, bubbles: true }),
      );
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    render(true, { systemPrompt: "sys" }, onOpenChange);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", metaKey: true, shiftKey: true, bubbles: true }),
      );
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true }));
    });
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  it("copies a finished reply and keeps a module-owned conversation after remounting", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    chatMock.next.push(async (request) => {
      request.options?.onChunk?.("第一段回复");
      return { content: "第一段回复" };
    });
    const session = new ChatSession();
    render(true, { systemPrompt: "sys" }, () => undefined, session);
    await typeAndSend("帮我想个开头");
    await act(async () => buttonByText("复制").click());
    expect(writeText).toHaveBeenCalledWith("第一段回复");

    act(() => root.unmount());
    root = createRoot(container);
    render(true, { systemPrompt: "sys" }, () => undefined, session);
    expect(container.querySelector(".ai-msg-assistant")?.textContent).toContain("第一段回复");
  });

  it("lists only providers that have a key", () => {
    render();
    const options = [...container.querySelectorAll("select[aria-label='选择模型服务商'] option")];
    expect(options.map((o) => o.textContent)).toEqual(["DeepSeek"]);
  });

  describe("quick actions and images", () => {
    const imageInput: AiImageInput = {
      maxPerMessage: 2,
      prepare: async (file) => ({
        id: `img-${file.size}`,
        mimeType: "image/jpeg",
        dataBase64: btoa(String(file.size)),
      }),
    };

    function renderWith(
      buildRequest: (input: ChatBuildInput) => Promise<{ messages: ChatRequest["messages"] }>,
      quickActions: AiQuickAction[] = [],
    ) {
      act(() => {
        root.render(
          <MemoryRouter>
            <AiChatWindow
              config={{ systemPrompt: "sys", buildRequest }}
              open
              onOpenChange={() => undefined}
              quickActions={quickActions}
              imageInput={imageInput}
            />
          </MemoryRouter>,
        );
      });
    }

    const echoBuild = vi.fn(async (input: ChatBuildInput) => ({
      messages: [{ role: "user" as const, content: input.text }],
    }));

    async function attach(...sizes: number[]) {
      const files = sizes.map(
        (n) => new File([new Uint8Array(n)], `${n}.png`, { type: "image/png" }),
      );
      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(fileInput, "files", { value: files, configurable: true });
      await act(async () => {
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }

    function allowVision() {
      const settings = useSettingsStore.getState().settings;
      useSettingsStore.setState({
        settings: {
          ...settings,
          providers: {
            ...settings.providers,
            deepseek: { ...settings.providers.deepseek, vision: "yes" },
          },
        },
      });
    }

    beforeEach(() => {
      echoBuild.mockClear();
    });

    it("a quick action sends its text with the action id and any extra requirement typed", async () => {
      chatMock.next.push(async () => ({ content: "批改结果" }));
      renderWith(echoBuild, [{ id: "review", label: "全面批改", text: "请全面批改这篇作文。" }]);
      const textarea = container.querySelector("textarea")!;
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      await act(async () => {
        setValue.call(textarea, "重点看语法");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => buttonByText("全面批改").click());

      expect(echoBuild.mock.calls[0]![0]).toMatchObject({
        text: "请全面批改这篇作文。\n\n补充要求：重点看语法",
        action: "review",
      });
      expect(textarea.value).toBe("");
    });

    it("a quick action whose check fails shows the reason and sends nothing", async () => {
      renderWith(echoBuild, [
        {
          id: "review",
          label: "全面批改",
          text: "x",
          check: () => "请先写作文，再点「全面批改」。",
        },
      ]);
      await act(async () => buttonByText("全面批改").click());
      expect(echoBuild).not.toHaveBeenCalled();
      expect(chatMock.calls).toHaveLength(0);
      expect(container.textContent).toContain("请先写作文，再点「全面批改」。");
    });

    it("blocks sending images to a model that cannot see them and keeps them attached", async () => {
      renderWith(echoBuild);
      await attach(3);
      expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(1);
      expect(container.textContent).toContain("当前模型不支持看图");

      await act(async () => buttonByText("发送").click());
      expect(echoBuild).not.toHaveBeenCalled();
      expect(container.textContent).toContain("不支持看图，看不到你附加的图片");
      expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(1);
    });

    it("sends attached images with the message on a vision model and shows them in the chat", async () => {
      allowVision();
      chatMock.next.push(async () => ({ content: "图表显示……" }));
      renderWith(echoBuild);
      await attach(3, 4, 5);
      expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(2);

      await act(async () => buttonByText("发送").click());
      const input = echoBuild.mock.calls[0]![0];
      expect(input.text).toBe("请看我附加的图片。");
      expect(input.supportsImages).toBe(true);
      expect(input.images.map((i) => i.id)).toEqual(["img-3", "img-4"]);
      expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(0);
      expect(container.querySelectorAll(".ai-msg-user img")).toHaveLength(2);
    });

    it("accepts a screenshot pasted into the input box", async () => {
      renderWith(echoBuild);
      const file = new File([new Uint8Array(7)], "shot.png", { type: "image/png" });
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", {
        value: { items: [{ kind: "file", type: "image/png", getAsFile: () => file }] },
      });
      await act(async () => {
        container.querySelector("textarea")!.dispatchEvent(paste);
      });
      expect(paste.defaultPrevented).toBe(true);
      expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(1);
    });

    describe("when the paste event carries nothing (WebKitGTK with an image-only clipboard)", () => {
      const read = vi.fn();
      beforeEach(() => {
        read.mockReset();
        Object.defineProperty(navigator, "clipboard", { value: { read }, configurable: true });
      });
      afterEach(() => {
        Reflect.deleteProperty(navigator, "clipboard");
      });

      const pasteWith = async (types: string[]) => {
        const paste = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(paste, "clipboardData", { value: { items: [], types } });
        await act(async () => {
          container.querySelector("textarea")!.dispatchEvent(paste);
        });
      };

      it("reads the image through the async clipboard API", async () => {
        read.mockResolvedValue([
          { types: ["image/png"], getType: async () => new Blob([new Uint8Array(7)]) },
        ]);
        renderWith(echoBuild);
        await pasteWith([]);
        expect(read).toHaveBeenCalledTimes(1);
        expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(1);
      });

      it("leaves an ordinary text paste alone", async () => {
        renderWith(echoBuild);
        await pasteWith(["text/plain"]);
        expect(read).not.toHaveBeenCalled();
        expect(container.querySelectorAll(".ai-pending-image")).toHaveLength(0);
      });
    });
  });
});
