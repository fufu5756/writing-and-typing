// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushAllFieldSavers,
  registeredFieldSaverCount,
  resetFieldSaversForTests,
} from "../logic/fieldSaver";
import { AutoSaveField } from "./AutoSaveField";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function typeInto(text: string) {
  const textarea = container.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("AutoSaveField with save-before-leave", () => {
  beforeEach(() => {
    resetFieldSaversForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("text typed less than a second ago is written by flushAllFieldSavers", async () => {
    const onSave = vi.fn(async () => undefined);
    act(() => root.render(<AutoSaveField label="简介" value="" multiline onSave={onSave} />));
    await typeInto("刚刚输入");
    expect(onSave).not.toHaveBeenCalled();

    await flushAllFieldSavers();
    expect(onSave).toHaveBeenCalledWith("刚刚输入");
  });

  it("a field closed with unsaved text stays registered until the retry succeeds", async () => {
    let fail = true;
    const onSave = vi.fn(async () => {
      if (fail) throw new Error("数据库忙");
    });
    act(() => root.render(<AutoSaveField label="背景故事" value="" multiline onSave={onSave} />));
    await typeInto("出生在海边");
    await act(async () => root.render(<></>));
    expect(registeredFieldSaverCount()).toBe(1);

    fail = false;
    await flushAllFieldSavers();
    expect(onSave).toHaveBeenLastCalledWith("出生在海边");
    expect(registeredFieldSaverCount()).toBe(0);
  });
});
