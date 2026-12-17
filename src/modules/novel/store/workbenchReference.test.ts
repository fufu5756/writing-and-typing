import { beforeEach, describe, expect, it } from "vitest";
import { useWorkbenchStore } from "./workbenchStore";

beforeEach(() => {
  useWorkbenchStore.setState({
    panel: "none",
    focusMode: false,
    referenceOpen: false,
    referenceChapterId: null,
    referenceHidToc: false,
    editor: null,
    referenceSavedPanel: null,
    cursor: { chapterId: "c1", anchor: 4, head: 9 },
  });
});

describe("reference panel layout", () => {
  it("on a 1366-wide window, hides the table of contents and the open side panel, then restores both", () => {
    useWorkbenchStore.getState().setPanel("info");
    useWorkbenchStore.getState().setReferenceOpen(true, 1366);
    expect(useWorkbenchStore.getState()).toMatchObject({
      referenceOpen: true,
      referenceHidToc: true,
      panel: "none",
      referenceSavedPanel: "info",
    });
    useWorkbenchStore.getState().setReferenceOpen(false, 1366);
    expect(useWorkbenchStore.getState()).toMatchObject({
      referenceOpen: false,
      referenceHidToc: false,
      panel: "info",
    });
  });

  it("keeps the table of contents and the side panel on a wide window", () => {
    useWorkbenchStore.getState().setPanel("search");
    useWorkbenchStore.getState().setReferenceOpen(true, 1600);
    expect(useWorkbenchStore.getState()).toMatchObject({
      referenceOpen: true,
      referenceHidToc: false,
      panel: "search",
    });
  });

  it("collapses again when the window shrinks, and restores when it grows, without changing the editor cursor", () => {
    useWorkbenchStore.getState().setPanel("info");
    useWorkbenchStore.getState().setReferenceOpen(true, 1600);
    useWorkbenchStore.getState().syncReferenceLayout(1366);
    expect(useWorkbenchStore.getState()).toMatchObject({
      referenceHidToc: true,
      panel: "none",
      cursor: { chapterId: "c1", anchor: 4, head: 9 },
    });
    useWorkbenchStore.getState().syncReferenceLayout(1600);
    expect(useWorkbenchStore.getState()).toMatchObject({
      referenceHidToc: false,
      panel: "info",
      cursor: { chapterId: "c1", anchor: 4, head: 9 },
    });
  });

  it("closes the reference panel when the editor opens the referenced chapter", async () => {
    useWorkbenchStore.setState({
      referenceOpen: true,
      referenceChapterId: "c2",
      referenceSavedPanel: "info",
      panel: "none",
    });
    await useWorkbenchStore.getState().selectChapter("c2");
    expect(useWorkbenchStore.getState()).toMatchObject({
      referenceOpen: false,
      referenceChapterId: null,
      panel: "info",
    });
  });
});
