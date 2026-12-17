// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { listTestResults } from "../logic/typingService";
import { useTypingTestStore } from "../store/typingTestStore";
import { TypingTestPage } from "./TypingTestPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function capture(): HTMLElement {
  const element = container.querySelector<HTMLElement>(".typing-capture");
  if (!element) throw new Error("typing area not rendered");
  return element;
}

function keydown(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    capture().dispatchEvent(event);
  });
  return event;
}

function typeText(text: string) {
  for (const char of text) keydown(char === "\n" ? "Enter" : char);
}

function buttonByText(text: string): HTMLButtonElement {
  const scope = container.querySelector('[role="dialog"]') ?? container;
  const button = [...scope.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

async function renderTestPage(content: string | null) {
  useTypingTestStore.setState({ active: content === null ? null : { content, presetId: null } });
  router = createMemoryRouter(
    [
      { path: "/english", element: <div>ENGLISH HOME</div> },
      { path: "/english/test", element: <div>SETUP PAGE</div> },
      { path: "/english/test/run", element: <TypingTestPage /> },
    ],
    { initialEntries: ["/english/test", "/english/test/run"], initialIndex: 1 },
  );
  act(() => root.render(<RouterProvider router={router} />));
  await settle();
}

beforeEach(async () => {
  await useFreshTestDatabase();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  useFeedbackStore.setState({ dialog: null, toasts: [] });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setDatabaseForTests(null);
});

describe("typing test page", () => {
  it("shows my input on top and the preset below, marking errors and the current position", async () => {
    await renderTestPage("abc");
    const panes = container.querySelectorAll(".typing-pane");
    expect(panes[0]?.classList.contains("typing-pane-input")).toBe(true);
    expect(panes[1]?.classList.contains("typing-pane-target")).toBe(true);
    expect(document.activeElement).toBe(capture());

    typeText("ax");
    expect(container.querySelector(".typing-pane-input .typing-typed-error")?.textContent).toBe(
      "x",
    );
    expect(container.querySelector(".typing-char-error")?.textContent).toBe("b");
    expect(container.querySelector(".typing-char-current")?.textContent).toBe("c");
  });

  it("ends at the last character, shows the result and saves it", async () => {
    await renderTestPage("ab\nc");
    keydown("Backspace");
    typeText("a");
    keydown("x");
    keydown("Backspace");
    keydown("Backspace", { repeat: true });
    keydown("Backspace", { repeat: true });
    typeText("ab\nc");
    await settle();

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("测试完成");
    expect(dialog?.textContent).toContain("Backspace 次数2");
    expect(dialog?.textContent).toContain("准确率100.0%");
    // 被退格删掉的错也进入「最常打错」；第一次测试没有对比
    expect(dialog?.querySelector('[aria-label="最常打错的字符"]')?.textContent).toBe("b × 1");
    expect(dialog?.querySelector('[aria-label="成绩对比"]')).toBeNull();
    // 结束后不再接受输入
    expect(keydown("z").defaultPrevented).toBe(false);

    const [saved] = await listTestResults();
    expect(saved).toMatchObject({ contentSnapshot: "ab\nc", backspaceCount: 2, charCount: 4 });
    // 最终文本全对，但中途打错又删掉的「x」也记了下来
    expect(saved?.errorCount).toBe(0);
    expect(saved?.errorLog).toEqual([
      { position: 1, expected: "b", typed: "x", offsetMs: expect.any(Number) as number },
    ]);
  });

  it("blocks paste and Ctrl+V and swallows cursor movement keys", async () => {
    await renderTestPage("abc");
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    act(() => {
      capture().dispatchEvent(paste);
    });
    expect(paste.defaultPrevented).toBe(true);
    expect(keydown("v", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(useFeedbackStore.getState().toasts.map((t) => t.message)).toContain("测试中不能粘贴");
    expect(keydown("ArrowLeft").defaultPrevented).toBe(true);
    expect(keydown("Tab").defaultPrevented).toBe(true);
    expect(container.querySelector(".typing-char-current")?.textContent).toBe("a");
  });

  it("asks before abandoning a started test with Esc, and saves nothing when abandoned", async () => {
    await renderTestPage("abcdef");
    typeText("ab");
    keydown("Escape");
    await settle();
    expect(useFeedbackStore.getState().dialog?.options.title).toBe("是否放弃本次测试？");

    act(() => useFeedbackStore.getState().closeDialog(false));
    await settle();
    expect(router.state.location.pathname).toBe("/english/test/run");
    typeText("c");
    expect(container.querySelector(".typing-char-current")?.textContent).toBe("d");

    keydown("Escape");
    await settle();
    act(() => useFeedbackStore.getState().closeDialog(true));
    await settle();
    expect(router.state.location.pathname).toBe("/english/test");
    expect(await listTestResults()).toEqual([]);
  });

  it("「退出测试」in the header asks the same question during a test", async () => {
    await renderTestPage("abcdef");
    typeText("a");
    act(() => buttonByText("退出测试").click());
    await settle();
    expect(useFeedbackStore.getState().dialog?.options.title).toBe("是否放弃本次测试？");
  });

  it("leaves without asking when nothing has been typed yet", async () => {
    await renderTestPage("abc");
    keydown("Escape");
    await settle();
    expect(useFeedbackStore.getState().dialog).toBeNull();
    expect(router.state.location.pathname).toBe("/english/test");
  });

  it("「再测一次」restarts the same content from zero", async () => {
    await renderTestPage("ab");
    typeText("ab");
    await settle();
    act(() => buttonByText("再测一次").click());
    await settle();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector(".typing-char-current")?.textContent).toBe("a");
    expect(container.textContent).toContain("进度 0 / 2");

    // 第二次测试和第一次对比（对比不含本次）
    typeText("ab");
    await settle();
    const compare = container.querySelector('[aria-label="成绩对比"]');
    expect(compare?.textContent).toContain("比上一次");
    expect(compare?.textContent).toContain("准确率 持平");
    expect(compare?.textContent).toContain("比历史最好");
    expect(await listTestResults()).toHaveLength(2);
  });

  it("「更换内容」goes back to the setup page", async () => {
    await renderTestPage("ab");
    typeText("ab");
    await settle();
    act(() => buttonByText("更换内容").click());
    await settle();
    expect(router.state.location.pathname).toBe("/english/test");
  });

  it("「返回」goes to the English home; a 1-character test has no speed", async () => {
    await renderTestPage("a");
    typeText("a");
    await settle();
    expect(container.textContent).toContain("用时太短");
    act(() => buttonByText("返回").click());
    await settle();
    expect(router.state.location.pathname).toBe("/english");
  });

  it("sends me back to the setup page when there is no content to test", async () => {
    await renderTestPage(null);
    expect(container.textContent).toContain("SETUP PAGE");
  });
});
