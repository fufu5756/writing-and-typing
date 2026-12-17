// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { addAuthorNote, listAuthorNotes } from "../logic/memoryService";
import { resetNovelAiForTests, useAiAssistantStore } from "../store/aiAssistantStore";
import { NovelMemoryDialog } from "./NovelMemoryDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function typeInto(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!button) throw new Error(`没有按钮：${text}`);
  return button;
}

describe("NovelMemoryDialog notes tab", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
    resetNovelAiForTests();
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

  it("opened from a notice's 修改, saving returns to the list instead of reopening the editor", async () => {
    const note = await addAuthorNote({
      novelId: null,
      chapterId: null,
      content: "老陈的钥匙是伏笔",
      originalQuote: "记住：老陈的钥匙是伏笔",
      status: "open",
    });
    useAiAssistantStore.getState().openMemory("notes", note.id);
    act(() => root.render(<NovelMemoryDialog currentNovelId={null} currentChapterId={null} />));
    await settle();

    const textarea = container.querySelector<HTMLTextAreaElement>(".memory-note-form textarea");
    expect(textarea?.value).toBe("老陈的钥匙是伏笔");
    act(() => typeInto(textarea!, "老陈的钥匙是伏笔，钥匙在面馆墙缝里"));
    await act(async () => buttonByText("保存").click());
    await settle();

    expect(container.querySelector(".memory-note-form")).toBeNull();
    expect(container.textContent).toContain("老陈的钥匙是伏笔，钥匙在面馆墙缝里");
    expect((await listAuthorNotes())[0]?.content).toBe("老陈的钥匙是伏笔，钥匙在面馆墙缝里");
  });
});
