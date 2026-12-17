// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFeedbackStore } from "../../../shared/components/feedback/feedbackStore";
import { createFieldSaver, resetFieldSaversForTests } from "../logic/fieldSaver";
import { useWorkbenchStore, type EditorHandle } from "../store/workbenchStore";
import {
  createCloseRequestedHandler,
  registerBeforeClose,
  resetCloseHooksForTests,
  runBeforeCloseHooks,
  useCloseDialogStore,
} from "../../../shared/utils/closeGuard";
import { saveBeforeWindowClose, useSaveBeforeLeave } from "./useSaveBeforeLeave";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeEditor(overrides: Partial<EditorHandle> = {}): EditorHandle {
  return {
    showChapter: async () => undefined,
    flush: async () => undefined,
    hasUnsavedChanges: () => false,
    getContent: () => "",
    getChapterContent: () => null,
    applyExternalContent: () => undefined,
    forgetChapter: () => undefined,
    select: () => undefined,
    openSearch: () => undefined,
    insertText: () => false,
    flashRange: () => undefined,
    prepareRecovery: async () => true,
    discardUnsaved: async () => undefined,
    ...overrides,
  };
}

function lastToast(): string | undefined {
  return useFeedbackStore.getState().toasts.at(-1)?.message;
}

function closeHandler() {
  return createCloseRequestedHandler(() => runBeforeCloseHooks());
}

beforeEach(() => {
  resetCloseHooksForTests();
  registerBeforeClose(saveBeforeWindowClose);
  resetFieldSaversForTests();
  useFeedbackStore.setState({ toasts: [] });
  useWorkbenchStore.setState({ editor: fakeEditor(), saveError: null });
});

describe("closing the window", () => {
  it("waits for unsaved info, character and setting fields before letting the window close", async () => {
    const order: string[] = [];
    const synopsis = createFieldSaver({
      label: "简介",
      initialValue: "",
      save: async (value) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push(`saved:${value}`);
      },
    });
    synopsis.setDraft("关窗前刚写的简介");
    const character = createFieldSaver({
      label: "姓名",
      initialValue: "",
      save: async (value) => {
        order.push(`saved:${value}`);
      },
    });
    character.setDraft("林月");
    const editorFlush = vi.fn(async () => {
      order.push("editor");
    });
    useWorkbenchStore.setState({ editor: fakeEditor({ flush: editorFlush }) });

    const preventDefault = vi.fn();
    await closeHandler()({ preventDefault });
    order.push("handler-returned");

    expect(preventDefault).not.toHaveBeenCalled();
    expect(order.at(-1)).toBe("handler-returned");
    expect(order).toContain("saved:关窗前刚写的简介");
    expect(order).toContain("saved:林月");
    expect(editorFlush).toHaveBeenCalledOnce();
  });

  it("keeps the window open and asks what to do when a field fails to save", async () => {
    createFieldSaver({
      label: "设定内容",
      initialValue: "",
      save: async () => {
        throw new Error("database is locked");
      },
    }).setDraft("魔法体系");

    const preventDefault = vi.fn();
    await closeHandler()({ preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    const problems = useCloseDialogStore.getState().problems;
    expect(problems).toHaveLength(1);
    expect(problems?.[0]?.reason).toContain("「设定内容」database is locked");
    // 输入框没有恢复记录：不能「先关闭，下次恢复」
    expect(problems?.[0]?.recoverable).toBe(false);
  });

  it("offers close-and-recover when the chapter text is in the recovery record", async () => {
    useWorkbenchStore.setState({
      editor: fakeEditor({ hasUnsavedChanges: () => true, prepareRecovery: async () => true }),
      saveError: "disk full",
    });
    const preventDefault = vi.fn();
    await closeHandler()({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    const problem = useCloseDialogStore.getState().problems?.[0];
    expect(problem?.reason).toContain("正文：disk full");
    expect(problem?.recoverable).toBe(true);
  });

  it("discarding drops unsaved chapter edits and field drafts, then the close goes through", async () => {
    const discardUnsaved = vi.fn(async () => undefined);
    let unsaved = true;
    useWorkbenchStore.setState({
      editor: fakeEditor({
        hasUnsavedChanges: () => unsaved,
        prepareRecovery: async () => false,
        discardUnsaved: async () => {
          unsaved = false;
          await discardUnsaved();
        },
      }),
      saveError: "disk full",
    });
    const save = vi.fn(async () => {
      throw new Error("disk full");
    });
    createFieldSaver({ label: "简介", initialValue: "", save }).setDraft("草稿");

    const result = await saveBeforeWindowClose({ force: false });
    expect(result).not.toBe(true);
    if (result === true) return;
    expect(result.recoverable).toBe(false);
    await result.discard();
    expect(discardUnsaved).toHaveBeenCalledOnce();
    save.mockClear();
    await expect(saveBeforeWindowClose({ force: false })).resolves.toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("lets a forced close through without trying to save again", async () => {
    const flush = vi.fn(async () => undefined);
    useWorkbenchStore.setState({ editor: fakeEditor({ flush, hasUnsavedChanges: () => true }) });
    await expect(saveBeforeWindowClose({ force: true })).resolves.toBe(true);
    expect(flush).not.toHaveBeenCalled();
  });
});

describe("leaving the workbench (back to the bookshelf)", () => {
  let container: HTMLDivElement;
  let root: Root;

  function Workbench() {
    useSaveBeforeLeave();
    return <p>workbench</p>;
  }

  function renderRouter() {
    const router = createMemoryRouter(
      [
        { path: "/novel/:novelId", element: <Workbench /> },
        { path: "/novel", element: <p>bookshelf</p> },
      ],
      { initialEntries: ["/novel/n1"] },
    );
    act(() => root.render(<RouterProvider router={router} />));
    return router;
  }

  async function navigateAndSettle(router: ReturnType<typeof createMemoryRouter>, to: string) {
    await act(async () => {
      void router.navigate(to);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("saves pending fields first, then goes to the bookshelf", async () => {
    let saved = "";
    createFieldSaver({
      label: "标题",
      initialValue: "",
      save: async (value) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        saved = value;
      },
    }).setDraft("雨夜归途");
    const router = renderRouter();

    await navigateAndSettle(router, "/novel");

    expect(saved).toBe("雨夜归途");
    expect(router.state.location.pathname).toBe("/novel");
    expect(container.textContent).toBe("bookshelf");
  });

  it("stays on the workbench and shows the error when saving fails; leaves once it succeeds", async () => {
    let fail = true;
    createFieldSaver({
      label: "简介",
      initialValue: "",
      save: async () => {
        if (fail) throw new Error("磁盘已满");
      },
    }).setDraft("未保存的简介");
    const router = renderRouter();

    await navigateAndSettle(router, "/novel");
    expect(router.state.location.pathname).toBe("/novel/n1");
    expect(container.textContent).toBe("workbench");
    expect(lastToast()).toContain("已留在当前页面");
    expect(lastToast()).toContain("「简介」磁盘已满");

    fail = false;
    await navigateAndSettle(router, "/novel");
    expect(router.state.location.pathname).toBe("/novel");
  });
});
