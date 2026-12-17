// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest } from "../../../shared/ai/types";
import { AiError } from "../../../shared/ai/types";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { createDefaultSettings } from "../../../shared/settings/types";
import { resetCloseHooksForTests, runBeforeCloseHooks } from "../../../shared/utils/closeGuard";
import { listChatMessages } from "../data/chatMessageRepository";
import { DEFAULT_NOVEL_AI_WINDOW_PREFS } from "../logic/aiWindowPrefs";
import { NOTE_EXTRACTION_SYSTEM_PROMPT } from "../logic/aiPrompt";
import { listAuthorNotes } from "../logic/memoryService";
import {
  getNovelChatSession,
  resetNovelAiForTests,
  useAiAssistantStore,
} from "../store/aiAssistantStore";
import { NovelModuleLayout } from "./NovelModuleLayout";

const chatMock = vi.hoisted(() => ({
  calls: [] as ChatRequest[],
  main: [] as Array<(request: ChatRequest) => Promise<{ content: string }>>,
  extraction: '{"notes":[]}',
}));

vi.mock("../../../shared/ai/chat", () => ({
  chat: (request: ChatRequest) => {
    chatMock.calls.push(request);
    if (request.messages[0]?.content.startsWith("你是作者交代事项提取助手")) {
      request.options?.onChunk?.(chatMock.extraction);
      return Promise.resolve({ content: chatMock.extraction });
    }
    if (
      request.messages[0]?.content.startsWith("你是") &&
      !request.messages[0]?.content.startsWith("你是一位陪伴作者")
    ) {
      return Promise.resolve({ content: "" });
    }
    const impl = chatMock.main.shift();
    return impl ? impl(request) : new Promise(() => undefined);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 可以从外面一段段推送内容、最后结束的流式请求 */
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

function renderApp(initial = "/novel/n1") {
  router = createMemoryRouter(
    [
      { path: "/", element: <Link to="/novel">首页</Link> },
      { path: "/english", element: <p>英文打字</p> },
      {
        path: "/novel",
        element: <NovelModuleLayout />,
        children: [
          { index: true, element: <p>书架</p> },
          { path: ":novelId", element: <p>工作台</p> },
        ],
      },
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

async function send(text: string) {
  const textarea = container.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "发送")!;
  await act(async () => button.click());
  await vi.waitFor(() => expect(chatMock.calls.length).toBeGreaterThan(0));
}

beforeEach(async () => {
  await useFreshTestDatabase();
  chatMock.calls.length = 0;
  chatMock.main.length = 0;
  chatMock.extraction = '{"notes":[]}';
  resetNovelAiForTests();
  resetCloseHooksForTests();
  const settings = createDefaultSettings();
  settings.providers.deepseek.apiKey = "sk-test";
  settings.backgroundAiTasksEnabled = false;
  useSettingsStore.setState({
    settings,
    loaded: true,
    recordAiUsage: vi.fn(async () => undefined),
  });
  useAiAssistantStore.setState({ prefs: { ...DEFAULT_NOVEL_AI_WINDOW_PREFS, open: true } });
  useFeedbackStore.setState({ dialog: null, toasts: [] });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetNovelAiForTests();
  setDatabaseForTests(null);
});

describe("novel AI reply lifecycle", () => {
  it("keeps generating across bookshelf, workbench, another novel, home and another module, and saves the reply", async () => {
    renderApp("/novel/n1");
    const reply = controllableReply();
    await send("帮我续写");
    reply.push("第一句。");

    await go("/novel");
    await go("/novel/n2");
    await go("/");
    await go("/english");
    expect(reply.signal?.aborted).toBe(false);
    expect(getNovelChatSession().getState().streaming).toBe(true);

    // 回到小说区：看得到生成中的回复
    await go("/novel");
    await vi.waitFor(() =>
      expect(container.querySelector(".ai-msg-assistant")?.textContent).toContain("第一句。"),
    );
    expect([...container.querySelectorAll("button")].some((b) => b.textContent === "停止")).toBe(
      true,
    );

    await go("/");
    reply.push("第二句。");
    await act(async () => reply.finish());
    await vi.waitFor(() => expect(getNovelChatSession().getState().streaming).toBe(false));

    const rows = await listChatMessages(null);
    expect(rows.map((r) => [r.role, r.content, r.status])).toEqual([
      ["user", "帮我续写", "done"],
      ["assistant", "第一句。第二句。", "done"],
    ]);

    await go("/novel");
    expect(container.querySelector(".ai-msg-assistant")?.textContent).toContain("第一句。第二句。");
  });

  it("collapsing the window does not cancel the reply", async () => {
    renderApp("/novel");
    const reply = controllableReply();
    await send("你好");
    await act(async () => useAiAssistantStore.getState().update({ open: false }));
    expect(reply.signal?.aborted).toBe(false);
    expect(container.querySelector(".ai-fab-busy")).not.toBeNull();
  });

  it("only closing the app ends the request, and the partial reply is saved", async () => {
    renderApp("/novel");
    const reply = controllableReply();
    await send("你好");
    reply.push("写到一半");
    await go("/");

    await act(async () => {
      expect(await runBeforeCloseHooks()).toEqual([]);
    });
    expect(reply.signal?.aborted).toBe(true);
    const rows = await listChatMessages(null);
    expect(rows.at(-1)).toMatchObject({ content: "写到一半", status: "stopped" });
  });

  it("the stop button ends the request", async () => {
    renderApp("/novel");
    const reply = controllableReply();
    await send("你好");
    reply.push("一点点");
    const stop = [...container.querySelectorAll("button")].find((b) => b.textContent === "停止")!;
    await act(async () => stop.click());
    expect(reply.signal?.aborted).toBe(true);
  });

  it("records author notes in the background after a reply and shows 已记住 with undo", async () => {
    useSettingsStore.setState({
      settings: { ...useSettingsStore.getState().settings, backgroundAiTasksEnabled: true },
    });
    chatMock.extraction = JSON.stringify({
      notes: [
        { content: "第 20 章回收那封信", quote: "第20章让他发现那封信", novel: "", chapter: "" },
      ],
    });
    renderApp("/novel");
    const reply = controllableReply();
    await send("这里埋个伏笔，第20章让他发现那封信");
    reply.push("好的。");
    await act(async () => reply.finish());

    await vi.waitFor(() =>
      expect(container.querySelector(".ai-notice-remembered")?.textContent).toContain(
        "已记住：第 20 章回收那封信",
      ),
    );
    expect(
      chatMock.calls.some((c) => c.messages[0]?.content === NOTE_EXTRACTION_SYSTEM_PROMPT),
    ).toBe(true);
    expect((await listAuthorNotes()).map((n) => n.content)).toEqual(["第 20 章回收那封信"]);

    const undo = [...container.querySelectorAll(".ai-notice button")].find(
      (b) => b.textContent === "撤销",
    ) as HTMLButtonElement;
    await act(async () => undo.click());
    await vi.waitFor(async () => expect(await listAuthorNotes()).toHaveLength(0));
  });

  it("does not run background tasks when they are turned off", async () => {
    renderApp("/novel");
    const reply = controllableReply();
    await send("你好");
    await act(async () => reply.finish());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chatMock.calls).toHaveLength(1);
  });
});
