// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest } from "../../../shared/ai/types";
import { AiError } from "../../../shared/ai/types";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { createDefaultSettings } from "../../../shared/settings/types";
import { resetCloseHooksForTests, runBeforeCloseHooks } from "../../../shared/utils/closeGuard";
import * as chatRepo from "../data/chatRepository";
import { markEssayReviewed } from "../data/essayRepository";
import { getRewrite } from "../data/rewriteRepository";
import { createId } from "../../../shared/utils/id";
import { createEssay, getEssay, saveEssayContent } from "../logic/essayService";
import { saveProfileByUser } from "../logic/profileService";
import { listScoreRecords } from "../logic/scoreService";
import { resetIeltsAiForTests, useIeltsAiStore } from "../store/ieltsAiStore";
import { getIeltsChatSession, resetIeltsChatForTests } from "../store/ieltsChatSessions";
import { IeltsEssayPage } from "./IeltsEssayPage";
import { IeltsHomePage } from "./IeltsHomePage";

const chatMock = vi.hoisted(() => ({
  calls: [] as ChatRequest[],
  main: [] as Array<(request: ChatRequest) => Promise<{ content: string }>>,
}));

vi.mock("../../../shared/ai/chat", () => ({
  chat: (request: ChatRequest) => {
    chatMock.calls.push(request);
    const impl = chatMock.main.shift();
    return impl ? impl(request) : new Promise(() => undefined);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function controllableReply() {
  const control = {
    push: (_text: string) => undefined as void,
    finish: () => undefined as void,
    signal: null as AbortSignal | null,
  };
  chatMock.main.push(
    (request) =>
      new Promise((resolve, reject) => {
        let text = "";
        control.signal = request.options?.signal ?? null;
        control.signal?.addEventListener("abort", () =>
          reject(new AiError("cancelled", "请求已取消")),
        );
        control.push = (chunk) => {
          text += chunk;
          request.options?.onChunk?.(chunk);
        };
        control.finish = () => resolve({ content: text });
      }),
  );
  return control;
}

let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;

function renderApp(initial: string) {
  router = createMemoryRouter(
    [
      { path: "/", element: <p>首页</p> },
      { path: "/ielts", element: <IeltsHomePage /> },
      { path: "/ielts/essays/:essayId", element: <IeltsEssayPage /> },
    ],
    { initialEntries: [initial] },
  );
  act(() => root.render(<RouterProvider router={router} />));
}

async function go(path: string) {
  await act(async () => {
    await router.navigate(path);
  });
}

function button(text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === text);
}

async function waitForWindow() {
  await vi.waitFor(() => expect(container.querySelector(".ai-window textarea")).not.toBeNull());
}

async function send(text: string) {
  await waitForWindow();
  const textarea = container.querySelector<HTMLTextAreaElement>(".ai-window textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("发送")!.click());
  await vi.waitFor(() => expect(chatMock.calls.length).toBeGreaterThan(0));
}

beforeEach(async () => {
  await useFreshTestDatabase();
  chatMock.calls.length = 0;
  chatMock.main.length = 0;
  resetIeltsChatForTests();
  resetIeltsAiForTests();
  resetCloseHooksForTests();
  const settings = createDefaultSettings();
  settings.providers.deepseek.apiKey = "sk-test";
  settings.backgroundAiTasksEnabled = false;
  useSettingsStore.setState({
    settings,
    loaded: true,
    recordAiUsage: vi.fn(async () => undefined),
  });
  useFeedbackStore.setState({ dialog: null, toasts: [] });
  useIeltsAiStore.getState().updatePrefs({ open: true });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetIeltsChatForTests();
  resetIeltsAiForTests();
  setDatabaseForTests(null);
});

describe("IELTS pages", () => {
  it("a reply keeps generating after leaving the essay and switching to another; it is saved to its own essay", async () => {
    const first = await createEssay("task2", "First topic");
    const second = await createEssay("task1", "Second topic");
    renderApp(`/ielts/essays/${first.id}`);
    const reply = controllableReply();
    await send("这段怎么改？");
    reply.push("第一句。");

    await go("/ielts");
    await vi.waitFor(() => expect(container.textContent).toContain("AI 回复中"));
    await go(`/ielts/essays/${second.id}`);
    await go("/");
    expect(reply.signal?.aborted).toBe(false);

    reply.push("第二句。");
    await act(async () => reply.finish());
    await vi.waitFor(() => expect(getIeltsChatSession(first.id).getState().streaming).toBe(false));
    const rows = await chatRepo.listChatMessages(first.id, false);
    expect(rows.map((r) => [r.role, r.content, r.status])).toEqual([
      ["user", "这段怎么改？", "done"],
      ["assistant", "第一句。第二句。", "done"],
    ]);
    expect(await chatRepo.listChatMessages(second.id, false)).toEqual([]);
  });

  it("closing the app saves the partial reply as stopped", async () => {
    const essay = await createEssay("task2", "topic");
    renderApp(`/ielts/essays/${essay.id}`);
    const reply = controllableReply();
    await send("hi");
    reply.push("写到一半");
    await act(async () => {
      await runBeforeCloseHooks();
    });
    expect(reply.signal?.aborted).toBe(true);
    const rows = await chatRepo.listChatMessages(essay.id, false);
    expect(rows.at(-1)).toMatchObject({ content: "写到一半", status: "stopped" });
  });

  it("「全面批改」 on an empty essay asks to write first; with text it sends the essay and records the score", async () => {
    const essay = await createEssay("task2", "Some people think");
    renderApp(`/ielts/essays/${essay.id}`);
    await waitForWindow();
    await act(async () => button("全面批改")!.click());
    expect(container.textContent).toContain("请先写作文，再点「全面批改」。");
    expect(chatMock.calls).toHaveLength(0);

    await act(async () => root.unmount());
    root = createRoot(container);
    await saveEssayContent(essay.id, "Cities are growing fast.");
    renderApp(`/ielts/essays/${essay.id}`);
    await waitForWindow();
    await vi.waitFor(() =>
      expect(
        container.querySelector<HTMLTextAreaElement>('textarea[aria-label="作文正文"]')?.value,
      ).toBe("Cities are growing fast."),
    );
    chatMock.main.push(async (request) => {
      const text = "总体评价……\n【评分】总分=6；TR=6；CC=6；LR=5.5；GRA=6";
      request.options?.onChunk?.(text);
      return { content: text };
    });
    await act(async () => button("全面批改")!.click());
    await vi.waitFor(() => expect(chatMock.calls).toHaveLength(1));
    const sent = chatMock.calls[0]!.messages.map((m) => m.content).join("\n");
    expect(sent).toContain("Cities are growing fast.");
    expect(sent).toContain("这是第一次评估");

    await vi.waitFor(async () => expect(await listScoreRecords()).toHaveLength(1));
    expect((await listScoreRecords())[0]).toMatchObject({ overall: 6, lexicalResource: 5.5 });
    expect((await getEssay(essay.id))?.reviewedAt).toBeTruthy();
    await vi.waitFor(() => expect(container.textContent).toContain("已记录分数"));

    // §7.3：批改时的正文存为一个版本，可以和改过的正文并排对比
    await vi.waitFor(() => expect(button("修改前后对比")).toBeDefined());
    const body = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="作文正文"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(body, "Cities are growing very fast.");
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("修改前后对比")!.click());
    const dialog = container.querySelector('[aria-label="修改前后对比"]')!;
    expect(dialog.querySelector(".essay-diff-before")?.textContent).toBe(
      "Cities are growing fast.",
    );
    expect(dialog.querySelector(".essay-diff-after ins")?.textContent).toBe("very ");
    expect(dialog.textContent).toContain("第 1 次批改");
  });

  it("rewrite keeps the original, survives reopening, and the compare request includes all three texts", async () => {
    const essay = await createEssay("task2", "Some people think");
    await saveEssayContent(essay.id, "Original essay text.");
    await markEssayReviewed(essay.id);
    await chatRepo.insertChatMessage({
      id: createId(),
      essayId: essay.id,
      role: "user",
      content: "请全面批改",
      status: "done",
      action: "review",
      provider: null,
      model: null,
      archived: false,
      createdAt: "2026-12-11T01:00:00.000Z",
    });
    await chatRepo.insertChatMessage({
      id: createId(),
      essayId: essay.id,
      role: "assistant",
      content: "上次批改：注意冠词。",
      status: "done",
      action: "review",
      provider: null,
      model: null,
      archived: false,
      createdAt: "2026-12-11T01:00:01.000Z",
    });
    renderApp(`/ielts/essays/${essay.id}`);
    await vi.waitFor(() => expect(button("重写一遍")).toBeDefined());
    await act(async () => button("重写一遍")!.click());
    await vi.waitFor(() =>
      expect(container.querySelector('textarea[aria-label="重写稿"]')).not.toBeNull(),
    );
    expect(container.querySelector('[aria-label="原文（只读）"]')?.textContent).toContain(
      "Original essay text.",
    );
    expect(container.querySelector('textarea[aria-label="作文正文"]')).toBeNull();

    const rewriteBox = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="重写稿"]',
    )!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(rewriteBox, "Rewritten essay text.");
      rewriteBox.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("隐藏原文")!.click());
    expect(container.querySelector('[aria-label="原文（只读）"]')).toBeNull();
    await act(async () => button("显示原文")!.click());
    expect(container.querySelector('[aria-label="原文（只读）"]')).not.toBeNull();

    await act(async () => {
      await runBeforeCloseHooks();
    });
    expect((await getEssay(essay.id))?.content).toBe("Original essay text.");
    expect((await getRewrite(essay.id))?.content).toBe("Rewritten essay text.");

    await act(async () => root.unmount());
    root = createRoot(container);
    renderApp(`/ielts/essays/${essay.id}`);
    await vi.waitFor(() =>
      expect(
        container.querySelector<HTMLTextAreaElement>('textarea[aria-label="重写稿"]')?.value,
      ).toBe("Rewritten essay text."),
    );
    expect((await getEssay(essay.id))?.content).toBe("Original essay text.");

    const reply = controllableReply();
    await act(async () => button("请 AI 对比进步")!.click());
    await vi.waitFor(() => expect(chatMock.calls).toHaveLength(1));
    const sent = chatMock.calls[0]!.messages.map((m) => m.content).join("\n");
    expect(sent).toContain("Original essay text.");
    expect(sent).toContain("上次批改：注意冠词。");
    expect(sent).toContain("Rewritten essay text.");

    await go("/");
    expect(reply.signal?.aborted).toBe(false);
    reply.push("进步了。");
    await act(async () => reply.finish());
    await vi.waitFor(() => expect(getIeltsChatSession(essay.id).getState().streaming).toBe(false));
    const rows = await chatRepo.listChatMessages(essay.id, false);
    expect(rows.at(-1)?.content).toBe("进步了。");
  });

  it("the first question on a brand-new essay carries my level, recurring errors and target band", async () => {
    await saveProfileByUser(
      "【当前水平估计】\n- Task 2：约 6.0\n【反复出现的错误】\n- 冠词｜3 次｜2026-12-11",
      7,
    );
    const essay = await createEssay("task1", "New chart topic");
    renderApp(`/ielts/essays/${essay.id}`);
    chatMock.main.push(async () => ({ content: "好的" }));
    await send("我现在大概什么水平？");
    const sent = chatMock.calls[0]!.messages.map((m) => m.content).join("\n");
    expect(sent).toContain("约 6.0");
    expect(sent).toContain("冠词｜3 次");
    expect(sent).toContain("目标分数：7.0");
    expect(sent).not.toContain("（档案为空：");
  });

  it("a notice shows only in the window of the essay it belongs to", async () => {
    const first = await createEssay("task2", "First topic");
    const second = await createEssay("task1", "Second topic");
    useIeltsAiStore
      .getState()
      .pushNotice({ essayId: first.id, kind: "score", text: "已记录分数：第一篇" });
    renderApp(`/ielts/essays/${first.id}`);
    await waitForWindow();
    expect(container.textContent).toContain("已记录分数：第一篇");

    await go(`/ielts/essays/${second.id}`);
    await waitForWindow();
    await vi.waitFor(() => expect(container.textContent).toContain("Second topic"));
    expect(container.textContent).not.toContain("已记录分数：第一篇");
  });
});
