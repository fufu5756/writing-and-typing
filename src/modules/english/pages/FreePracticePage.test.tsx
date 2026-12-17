// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { resetCloseHooksForTests, runBeforeCloseHooks } from "../../../shared/utils/closeGuard";
import {
  addPage,
  listDeletedPages,
  loadFreePracticePrefs,
  openNotebook,
  savePageContent,
} from "../logic/freePracticeService";
import { FreePracticePage } from "./FreePracticePage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function textarea(): HTMLTextAreaElement {
  const element = container.querySelector<HTMLTextAreaElement>(".ruled-input");
  if (!element) throw new Error("page not rendered");
  return element;
}

function typeInto(value: string) {
  const element = textarea();
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((b) =>
    (b.textContent ?? "").startsWith(text),
  );
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
}

function click(element: HTMLElement) {
  act(() => element.click());
}

function pageNumber(): string {
  return container.querySelector(".free-page-number")?.textContent ?? "";
}

async function answerDialog(confirm: boolean) {
  await settle();
  act(() => useFeedbackStore.getState().closeDialog(confirm));
  await settle();
}

async function renderPage({ strict = false } = {}) {
  router = createMemoryRouter(
    [
      { path: "/english", element: <div>ENGLISH HOME</div> },
      { path: "/english/free", element: <FreePracticePage /> },
    ],
    { initialEntries: ["/english", "/english/free"], initialIndex: 1 },
  );
  const app = <RouterProvider router={router} />;
  act(() => root.render(strict ? <StrictMode>{app}</StrictMode> : app));
  await settle();
}

beforeEach(async () => {
  await useFreshTestDatabase();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  useFeedbackStore.setState({ dialog: null, toasts: [] });
  resetCloseHooksForTests();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setDatabaseForTests(null);
});

describe("free practice notebook page (§6.2)", () => {
  it("opens a ruled page ready to type, with no timer, speed or key counting", async () => {
    await renderPage();
    expect(pageNumber()).toBe("第 1 / 1 页");
    expect(textarea().getAttribute("aria-label")).toBe("横线本第 1 页");
    expect(textarea().getAttribute("spellcheck")).toBe("false");
    const paper = container.querySelector<HTMLElement>(".ruled-paper");
    expect(paper?.style.getPropertyValue("--paper-line")).toBe("40px");
    expect(paper?.dataset.ruleOffset).toBeDefined();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/WPM|用时|Backspace/);
  });

  it("auto-saves about a second after typing stops, and the text is there next time", async () => {
    await renderPage();
    typeInto("Dear diary,\nToday I typed on lined paper.");
    expect(container.querySelector(".free-status")?.textContent).toBe("等待保存…");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    await settle();
    expect(container.querySelector(".free-status")?.textContent).toBe("已自动保存");
    expect((await openNotebook())[0]?.content).toBe("Dear diary,\nToday I typed on lined paper.");

    act(() => root.unmount());
    root = createRoot(container);
    await renderPage();
    expect(textarea().value).toBe("Dear diary,\nToday I typed on lined paper.");
  });

  it("still auto-saves under StrictMode, which mounts the page twice in development", async () => {
    await renderPage({ strict: true });
    expect(pageNumber()).toBe("第 1 / 1 页");
    typeInto("strict mode text");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    await settle();
    expect(container.querySelector(".free-status")?.textContent).toBe("已自动保存");
    const pages = await openNotebook();
    expect(pages.map((p) => p.content)).toEqual(["strict mode text"]);
  });

  it("opens with the caret at the end of the page so writing continues where it stopped", async () => {
    const [page] = await openNotebook();
    await savePageContent(page!.id, "Line one.\nLine two.");
    await renderPage();
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    });
    expect(document.activeElement).toBe(textarea());
    expect(textarea().selectionStart).toBe("Line one.\nLine two.".length);
  });

  it("saves unsaved text before leaving the page", async () => {
    await renderPage();
    typeInto("left in a hurry");
    await act(async () => {
      await router.navigate("/english");
    });
    await settle();
    expect(router.state.location.pathname).toBe("/english");
    expect((await openNotebook())[0]?.content).toBe("left in a hurry");
  });

  it("saves unsaved text when the app is closed", async () => {
    await renderPage();
    typeInto("closing now");
    let problems: unknown[] = ["not run"];
    await act(async () => {
      problems = await runBeforeCloseHooks();
    });
    expect(problems).toEqual([]);
    expect((await openNotebook())[0]?.content).toBe("closing now");
  });

  it("adds pages and flips between them with the buttons and Ctrl+PageUp / PageDown", async () => {
    await renderPage();
    typeInto("page one");
    click(button("＋ 新的一页"));
    await settle();
    expect(pageNumber()).toBe("第 2 / 2 页");
    expect(textarea().value).toBe("");
    typeInto("page two");

    click(button("‹ 上一页"));
    await settle();
    expect(pageNumber()).toBe("第 1 / 2 页");
    expect(textarea().value).toBe("page one");

    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "PageDown", ctrlKey: true, bubbles: true }),
      );
    });
    await settle();
    expect(pageNumber()).toBe("第 2 / 2 页");
    expect(textarea().value).toBe("page two");
    expect(button("下一页").disabled).toBe(true);
  });

  it("reopens on the page I was last looking at", async () => {
    const [first] = await openNotebook();
    const second = await addPage();
    await savePageContent(first!.id, "first");
    await savePageContent(second.id, "second");
    await renderPage();
    click(button("下一页"));
    await settle();
    expect((await loadFreePracticePrefs()).lastPageId).toBe(second.id);

    act(() => root.unmount());
    root = createRoot(container);
    await renderPage();
    expect(pageNumber()).toBe("第 2 / 2 页");
    expect(textarea().value).toBe("second");
  });

  it("clearing a page asks first and can be undone", async () => {
    await renderPage();
    typeInto("do not lose me");
    click(button("清空本页"));
    await settle();
    expect(useFeedbackStore.getState().dialog?.options.title).toBe("清空第 1 页？");
    await answerDialog(false);
    expect(textarea().value).toBe("do not lose me");

    click(button("清空本页"));
    await answerDialog(true);
    expect(textarea().value).toBe("");
    click(button("撤销"));
    await settle();
    expect(textarea().value).toBe("do not lose me");
    expect(container.querySelector(".free-undo")).toBeNull();
  });

  it("deleting a page asks first, moves it to recently deleted, and it can be restored", async () => {
    await renderPage();
    typeInto("page one");
    click(button("＋ 新的一页"));
    await settle();
    typeInto("page two");

    click(button("删除本页"));
    await settle();
    expect(useFeedbackStore.getState().dialog?.options.title).toBe("删除第 2 页？");
    await answerDialog(true);
    await settle();
    expect(pageNumber()).toBe("第 1 / 1 页");
    expect((await listDeletedPages()).map((p) => p.content)).toEqual(["page two"]);

    click(button("最近删除（1）"));
    await settle();
    expect(container.querySelector(".free-deleted")?.textContent).toContain("page two");
    click(button("恢复"));
    await settle();
    expect(pageNumber()).toBe("第 2 / 2 页");
    expect(textarea().value).toBe("page two");
  });

  it("switches font and size, keeping the line spacing equal to the line height", async () => {
    await renderPage();
    const select = container.querySelector<HTMLSelectElement>(".free-option select")!;
    act(() => {
      select.value = "caveat";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    click(button("大"));
    await settle();
    const paper = container.querySelector<HTMLElement>(".ruled-paper")!;
    expect(paper.style.getPropertyValue("--paper-font")).toBe('"Caveat"');
    expect(paper.style.getPropertyValue("--paper-line")).toBe("48px");
    expect(paper.style.getPropertyValue("--paper-pad-top")).toBe("48px");
    expect(await loadFreePracticePrefs()).toMatchObject({ font: "caveat", size: "large" });
  });
});
