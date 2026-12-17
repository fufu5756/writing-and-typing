// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import {
  listDeletedPresets,
  listPresets,
  loadTypingDraft,
  savePresetAsTemplate,
} from "../logic/typingService";
import { useTypingTestStore } from "../store/typingTestStore";
import { TypingSetupPage } from "./TypingSetupPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;

async function settle(rounds = 5) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function textarea(): HTMLTextAreaElement {
  const element = container.querySelector<HTMLTextAreaElement>("textarea");
  if (!element) throw new Error("textarea missing");
  return element;
}

function typeInto(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    setter?.call(textarea(), value);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

async function renderSetup() {
  router = createMemoryRouter(
    [
      { path: "/english/test", element: <TypingSetupPage /> },
      { path: "/english/test/run", element: <div>RUN PAGE</div> },
    ],
    { initialEntries: ["/english/test"] },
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
  useTypingTestStore.setState({ active: null });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setDatabaseForTests(null);
});

describe("typing test setup page", () => {
  it("cannot start with empty content", async () => {
    await renderSetup();
    expect(buttonByText("开始测试").disabled).toBe(true);
    expect(container.textContent).toContain("请先输入或粘贴要测试的内容");
  });

  it("shows the checks and starts with Tab and full-width spaces converted", async () => {
    await renderSetup();
    typeInto("It’s\ta\u3000test ");
    expect(container.textContent).toContain("开始时会统一转换为普通空格");
    expect(container.textContent).toContain("弯引号");
    expect(container.textContent).toContain("结尾有空格或换行");

    act(() => buttonByText("开始测试").click());
    await settle();
    expect(useTypingTestStore.getState().active).toEqual({
      content: "It’s a test ",
      presetId: null,
    });
    expect(router.state.location.pathname).toBe("/english/test/run");
  });

  it("saves the content as a template and lists it", async () => {
    await renderSetup();
    typeInto("The quick brown fox jumps");
    act(() => buttonByText("存为模板").click());
    await settle();
    expect(useFeedbackStore.getState().dialog?.options.title).toBe("存为模板");
    act(() => useFeedbackStore.getState().closeDialog("Fox"));
    await settle();
    expect((await listPresets()).map((p) => p.name)).toEqual(["Fox"]);
    expect(container.querySelector(".preset-item.is-active")?.textContent).toContain("Fox");
  });

  it("loads a template into the box and deletes it into recently deleted", async () => {
    await savePresetAsTemplate("Pangram", "Pack my box with five dozen liquor jugs.");
    await renderSetup();
    const use = container.querySelector<HTMLButtonElement>(".preset-use");
    act(() => use?.click());
    await settle();
    expect(textarea().value).toBe("Pack my box with five dozen liquor jugs.");

    act(() => buttonByText("删除").click());
    await settle();
    act(() => useFeedbackStore.getState().closeDialog(true));
    await settle();
    expect(await listPresets()).toEqual([]);
    expect((await listDeletedPresets()).map((p) => p.name)).toEqual(["Pangram"]);
    expect(container.textContent).toContain("最近删除（1）");
  });

  it("asks before a template replaces unsaved text", async () => {
    await savePresetAsTemplate("Pangram", "Pack my box");
    await renderSetup();
    typeInto("my own text");
    act(() => container.querySelector<HTMLButtonElement>(".preset-use")?.click());
    await settle();
    expect(useFeedbackStore.getState().dialog?.options.title).toContain("替换当前内容");
    act(() => useFeedbackStore.getState().closeDialog(false));
    await settle();
    expect(textarea().value).toBe("my own text");
  });

  it("normalizes quotes, dashes and full-width punctuation copied from a webpage", async () => {
    await renderSetup();
    typeInto("It’s “fine”—ok… Ｈｅｌｌｏ");
    act(() => buttonByText("一键规范化").click());
    await settle();
    expect(textarea().value).toBe('It\'s "fine"-ok... Hello');
    expect(useTypingTestStore.getState().active).toBeNull();
  });

  it("auto-saves the unstarted text so it is still there next time", async () => {
    await renderSetup();
    typeInto("keep me");
    act(() => root.unmount());
    root = createRoot(container);
    await settle();
    expect((await loadTypingDraft()).content).toBe("keep me");
  });
});
