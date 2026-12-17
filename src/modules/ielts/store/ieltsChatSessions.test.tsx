// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest } from "../../../shared/ai/types";
import { AiError } from "../../../shared/ai/types";
import type {
  ChatMessage,
  ChatPersistence,
} from "../../../shared/components/AiChatWindow/chatSession";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { createDefaultSettings } from "../../../shared/settings/types";
import { resetCloseHooksForTests, runBeforeCloseHooks } from "../../../shared/utils/closeGuard";

const chatMock = vi.hoisted(() => ({
  calls: [] as ChatRequest[],
  finish: [] as Array<(text: string) => void>,
}));

vi.mock("../../../shared/ai/chat", () => ({
  chat: (request: ChatRequest) => {
    chatMock.calls.push(request);
    return new Promise((resolve, reject) => {
      chatMock.finish.push((text) => resolve({ content: text }));
      request.options?.signal?.addEventListener("abort", () =>
        reject(new AiError("cancelled", "请求已取消")),
      );
    });
  },
}));

import { AiChatWindow } from "../../../shared/components/AiChatWindow/AiChatWindow";
import {
  configureIeltsChat,
  getIeltsChatSession,
  ieltsChatRegistry,
  resetIeltsChatForTests,
} from "./ieltsChatSessions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saved = new Map<string, Map<string, ChatMessage>>();

function essayPersistence(essayId: string): ChatPersistence {
  const rows = saved.get(essayId) ?? new Map<string, ChatMessage>();
  saved.set(essayId, rows);
  return {
    load: async () => ({ messages: [...rows.values()], archivedCount: 0 }),
    append: async (message) => void rows.set(message.id, { ...message }),
    update: async (id, patch) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, ...patch });
    },
    remove: async (ids) => ids.forEach((id) => rows.delete(id)),
  };
}

function savedReplies(essayId: string) {
  return [...(saved.get(essayId)?.values() ?? [])]
    .filter((m) => m.role === "assistant")
    .map((m) => ({ content: m.content, status: m.status }));
}

let container: HTMLDivElement;
let root: Root;

function showEssay(essayId: string, open = true) {
  act(() => {
    root.render(
      <MemoryRouter>
        <AiChatWindow
          config={{ systemPrompt: "sys" }}
          open={open}
          onOpenChange={() => undefined}
          session={getIeltsChatSession(essayId)}
        />
      </MemoryRouter>,
    );
  });
}

function leavePage() {
  act(() => root.unmount());
  root = createRoot(container);
}

async function typeAndSend(text: string) {
  const textarea = container.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => buttonByText("发送").click());
  await vi.waitFor(() => expect(chatMock.calls.length).toBeGreaterThan(0));
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw new Error(`button ${text} not found`);
  return button;
}

async function streamThenFinish(index: number, text: string) {
  await act(async () => {
    chatMock.calls[index]!.options!.onChunk!(text);
    chatMock.finish[index]!(text);
  });
}

describe("IELTS AI window request lifetime (same rule as the novel area)", () => {
  beforeEach(() => {
    chatMock.calls.length = 0;
    chatMock.finish.length = 0;
    saved.clear();
    resetCloseHooksForTests();
    resetIeltsChatForTests();
    configureIeltsChat({ persistence: essayPersistence });
    const settings = createDefaultSettings();
    settings.defaultProvider = "deepseek";
    settings.providers.deepseek.apiKey = "sk-test";
    useSettingsStore.setState({
      settings,
      loaded: true,
      recordAiUsage: vi.fn(async () => undefined),
    });
    useFeedbackStore.setState({ dialog: null, toasts: [] });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetIeltsChatForTests();
    resetCloseHooksForTests();
  });

  it("leaving the page does not cancel; the reply is saved to that essay's conversation", async () => {
    showEssay("essay-1");
    await typeAndSend("全面批改");
    const signal = chatMock.calls[0]!.options!.signal!;

    leavePage();
    expect(signal.aborted).toBe(false);
    expect(ieltsChatRegistry().getStreamingKeys()).toEqual(["essay-1"]);

    await streamThenFinish(0, "离开后写完的批改");
    expect(savedReplies("essay-1")).toEqual([{ content: "离开后写完的批改", status: "done" }]);

    showEssay("essay-1");
    await vi.waitFor(() => expect(container.textContent).toContain("离开后写完的批改"));
  });

  it("switching to another essay does not cancel; each reply goes to its own essay", async () => {
    showEssay("essay-1");
    await typeAndSend("问第一篇");
    showEssay("essay-2");
    await vi.waitFor(() => expect(container.querySelector("textarea")).toBeTruthy());
    expect(chatMock.calls[0]!.options!.signal!.aborted).toBe(false);

    await typeAndSend("问第二篇");
    await vi.waitFor(() => expect(chatMock.calls).toHaveLength(2));
    await streamThenFinish(0, "第一篇的回复");
    await streamThenFinish(1, "第二篇的回复");

    expect(savedReplies("essay-1")).toEqual([{ content: "第一篇的回复", status: "done" }]);
    expect(savedReplies("essay-2")).toEqual([{ content: "第二篇的回复", status: "done" }]);
    expect(container.textContent).toContain("第二篇的回复");
    expect(container.textContent).not.toContain("第一篇的回复");
  });

  it("collapsing the window does not cancel", async () => {
    showEssay("essay-1");
    await typeAndSend("语法纠错");
    showEssay("essay-1", false);
    expect(chatMock.calls[0]!.options!.signal!.aborted).toBe(false);
    await streamThenFinish(0, "收起时写完");
    expect(savedReplies("essay-1")).toEqual([{ content: "收起时写完", status: "done" }]);
  });

  it("「停止」 ends the request and keeps what was generated", async () => {
    showEssay("essay-1");
    await typeAndSend("词汇升级");
    await act(async () => chatMock.calls[0]!.options!.onChunk!("一半"));
    await act(async () => buttonByText("停止").click());
    expect(chatMock.calls[0]!.options!.signal!.aborted).toBe(true);
    await vi.waitFor(() =>
      expect(savedReplies("essay-1")).toEqual([{ content: "一半", status: "stopped" }]),
    );
  });

  it("closing the app ends the request after saving the partial reply", async () => {
    const abortBackground = vi.fn();
    configureIeltsChat({ beforeClose: abortBackground });
    showEssay("essay-1");
    await typeAndSend("高分改写");
    leavePage();
    await act(async () => chatMock.calls[0]!.options!.onChunk!("关闭前已生成的部分"));

    await expect(runBeforeCloseHooks()).resolves.toEqual([]);

    expect(chatMock.calls[0]!.options!.signal!.aborted).toBe(true);
    expect(abortBackground).toHaveBeenCalledOnce();
    expect(savedReplies("essay-1")).toEqual([{ content: "关闭前已生成的部分", status: "stopped" }]);
  });
});
