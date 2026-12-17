// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { findNameCandidates, nameCompletion, readCompletion } from "./nameCompletion";

const NAMES = ["林晚秋", "林深", "雾港", "雾港码头", "晚风"];

describe("findNameCandidates", () => {
  it("prefers a two-character prefix and falls back to one", () => {
    expect(findNameCandidates("她看见林晚", NAMES)).toEqual({
      prefix: "林晚",
      options: ["林晚秋"],
    });
    expect(findNameCandidates("她看见林", NAMES)).toEqual({
      prefix: "林",
      options: ["林晚秋", "林深"],
    });
    expect(findNameCandidates("回到雾港", NAMES)).toEqual({
      prefix: "雾港",
      options: ["雾港码头"],
    });
  });

  it("ignores punctuation, spaces and complete names", () => {
    expect(findNameCandidates("林。", NAMES)).toBeNull();
    expect(findNameCandidates("林 ", NAMES)).toBeNull();
    expect(findNameCandidates("", NAMES)).toBeNull();
    expect(findNameCandidates("林深", ["林深"])).toBeNull();
  });
});

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
});

function setup(enabled = true) {
  const extension = nameCompletion({ getNames: () => NAMES, isEnabled: () => enabled });
  view = new EditorView({
    state: EditorState.create({ doc: "", extensions: [extension] }),
    parent: document.body,
  });
  const type = (text: string, userEvent = "input.type") => {
    const at = view!.state.selection.main.head;
    view!.dispatch({
      changes: { from: at, insert: text },
      selection: EditorSelection.cursor(at + text.length),
      userEvent,
    });
  };
  const press = (key: string) =>
    runScopeHandlers(view!, new KeyboardEvent("keydown", { key }), "editor");
  const current = () => readCompletion(view!.state, extension);
  return { type, press, current };
}

describe("name completion in the editor (§5.4)", () => {
  it("offers names after typed input and completes with Tab", () => {
    const { type, press, current } = setup();
    type("他看见林");
    expect(current()?.options).toEqual(["林晚秋", "林深"]);
    expect(press("ArrowDown")).toBe(true);
    expect(current()?.selected).toBe(1);
    expect(press("Tab")).toBe(true);
    expect(view!.state.doc.toString()).toBe("他看见林深");
    expect(current()).toBeNull();
  });

  it("does not pop up for IME composition input and leaves keys to the IME", () => {
    const { type, press, current } = setup();
    type("林", "input.type.compose");
    expect(current()).toBeNull();
    expect(press("Tab")).toBe(false);
    expect(press("ArrowDown")).toBe(false);
  });

  it("Enter only confirms after a candidate was chosen with the arrows", () => {
    const { type, press, current } = setup();
    type("走向雾");
    expect(current()?.options).toEqual(["雾港", "雾港码头"]);
    expect(press("Enter")).toBe(false);

    type("港");
    expect(current()?.options).toEqual(["雾港码头"]);
    press("ArrowDown");
    expect(press("Enter")).toBe(true);
    expect(view!.state.doc.toString()).toBe("走向雾港码头");
  });

  it("Esc closes, moving the cursor closes, and the setting turns it off", () => {
    const first = setup();
    first.type("林");
    expect(first.press("Escape")).toBe(true);
    expect(first.current()).toBeNull();
    first.type("晚");
    expect(first.current()?.options).toEqual(["林晚秋"]);
    view!.dispatch({ selection: EditorSelection.cursor(0) });
    expect(first.current()).toBeNull();
    view!.destroy();

    const off = setup(false);
    off.type("林");
    expect(off.current()).toBeNull();
  });
});
