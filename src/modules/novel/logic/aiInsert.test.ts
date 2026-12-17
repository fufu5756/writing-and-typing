import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { aiInsertTransaction } from "../components/editor/editorSetup";
import * as chapterService from "./chapterService";
import * as novelService from "./novelService";
import * as revisionService from "./revisionService";

/** 阶段 3 延后的第 1 条：插到失焦前的光标处、先存快照、可撤销 */
describe("插入到光标处", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });

  afterEach(() => setDatabaseForTests(null));

  function editorWith(doc: string, cursor: number) {
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: [history()],
    });
    const view = {
      get state() {
        return state;
      },
      dispatch: (tr: ReturnType<EditorState["update"]>) => {
        state = tr.state;
      },
    };
    return view;
  }

  it("inserts at the cursor saved before the editor lost focus, not where the selection is now", () => {
    const view = editorWith("雨夜。街角的路灯坏了。", 0);
    view.dispatch(
      view.state.update(aiInsertTransaction(view.state, "【插入】", { anchor: 6, head: 6 })),
    );
    expect(view.state.doc.toString()).toBe("雨夜。街角的【插入】路灯坏了。");
    expect(view.state.selection.main.head).toBe(10);
  });

  it("inserts after a saved selection instead of replacing it", () => {
    const view = editorWith("周默把伞递给林雨。", 0);
    view.dispatch(
      view.state.update(aiInsertTransaction(view.state, "（新句）", { anchor: 5, head: 2 })),
    );
    expect(view.state.doc.toString()).toBe("周默把伞递（新句）给林雨。");
  });

  it("falls back to the current selection and clamps to the document", () => {
    const view = editorWith("短文", 1);
    view.dispatch(view.state.update(aiInsertTransaction(view.state, "A", null)));
    expect(view.state.doc.toString()).toBe("短A文");
    const clamped = editorWith("短文", 0);
    clamped.dispatch(
      clamped.state.update(aiInsertTransaction(clamped.state, "B", { anchor: 99, head: 99 })),
    );
    expect(clamped.state.doc.toString()).toBe("短文B");
  });

  it("is undone in one step with Ctrl+Z", () => {
    const view = editorWith("原文", 2);
    view.dispatch(
      view.state.update(
        aiInsertTransaction(view.state, "很长的一段 AI 回复", { anchor: 1, head: 1 }),
      ),
    );
    expect(view.state.doc.toString()).not.toBe("原文");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("原文");
  });

  it("stores a 「插入 AI 内容前」 snapshot before handing the text to the editor", async () => {
    const novel = await novelService.createNovel("旧码头");
    const [chapter] = await chapterService.listChapters(novel.id);
    const insert = vi.fn(() => true);
    const inserted = await revisionService.insertAiReply({
      chapterId: chapter!.id,
      currentContent: "插入前的正文",
      text: "AI 写的句子",
      insert,
    });
    expect(inserted).toBe(true);
    expect(insert).toHaveBeenCalledWith(chapter!.id, "AI 写的句子");
    const revisions = await revisionService.listRevisions(chapter!.id);
    expect(revisions.map((r) => r.reason)).toEqual(["before_ai_insert"]);
    expect((await revisionService.getRevision(revisions[0]!.id))?.content).toBe("插入前的正文");
  });

  it("does not insert when the snapshot cannot be saved", async () => {
    const insert = vi.fn(() => true);
    await expect(
      revisionService.insertAiReply({
        chapterId: "missing-chapter",
        currentContent: "正文",
        text: "AI 写的句子",
        insert,
      }),
    ).rejects.toThrow();
    expect(insert).not.toHaveBeenCalled();
  });
});
