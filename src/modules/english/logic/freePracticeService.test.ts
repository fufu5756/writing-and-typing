import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import {
  addPage,
  deletePage,
  deletePageForever,
  listDeletedPages,
  loadFreePracticePrefs,
  openNotebook,
  parseFreePracticePrefs,
  purgeExpiredPages,
  restorePage,
  saveFreePracticePrefs,
  savePageContent,
} from "./freePracticeService";

beforeEach(async () => {
  await useFreshTestDatabase();
});
afterEach(() => setDatabaseForTests(null));

describe("notebook pages (§6.2)", () => {
  it("opening an empty notebook creates page 1, and opening again reuses it", async () => {
    const [first] = await openNotebook();
    expect(first).toMatchObject({ pageNumber: 1, content: "", notebookId: "default" });
    expect((await openNotebook()).map((p) => p.id)).toEqual([first!.id]);
  });

  it("opening twice at the same time still creates only one page 1", async () => {
    const [a, b] = await Promise.all([openNotebook(), openNotebook()]);
    expect(a.map((p) => p.id)).toEqual(b.map((p) => p.id));
    expect((await openNotebook()).map((p) => p.pageNumber)).toEqual([1]);
  });

  it("adding pages at the same time gives each its own page number", async () => {
    await openNotebook();
    await Promise.all([addPage(), addPage(), addPage()]);
    expect((await openNotebook()).map((p) => p.pageNumber)).toEqual([1, 2, 3, 4]);
  });

  it("keeps content after reopening (auto-saved text is still there next time)", async () => {
    const [page] = await openNotebook();
    await savePageContent(page!.id, "The quick brown fox\njumps over the lazy dog.");
    const [reopened] = await openNotebook();
    expect(reopened?.content).toBe("The quick brown fox\njumps over the lazy dog.");
  });

  it("adds pages at the end in order", async () => {
    await openNotebook();
    await addPage();
    await addPage();
    expect((await openNotebook()).map((p) => p.pageNumber)).toEqual([1, 2, 3]);
  });

  it("deleting moves a page to recently deleted; restoring puts it back in its place", async () => {
    const [p1] = await openNotebook();
    const p2 = await addPage();
    const p3 = await addPage();
    await savePageContent(p2.id, "page two");
    await deletePage(p2.id);
    expect((await openNotebook()).map((p) => p.id)).toEqual([p1!.id, p3.id]);
    expect((await listDeletedPages()).map((p) => p.content)).toEqual(["page two"]);

    // 删除后新建的页不和被删的页撞号
    const p4 = await addPage();
    expect(p4.pageNumber).toBe(4);

    await restorePage(p2.id);
    expect((await openNotebook()).map((p) => p.id)).toEqual([p1!.id, p2.id, p3.id, p4.id]);
    expect(await listDeletedPages()).toEqual([]);
  });

  it("deleting the only page leaves a fresh empty page to write on", async () => {
    const [only] = await openNotebook();
    await savePageContent(only!.id, "old");
    await deletePage(only!.id);
    const pages = await openNotebook();
    expect(pages).toHaveLength(1);
    expect(pages[0]?.id).not.toBe(only!.id);
    expect(pages[0]?.content).toBe("");
  });

  it("deleting forever only works on deleted pages", async () => {
    const [page] = await openNotebook();
    await deletePageForever(page!.id);
    expect((await openNotebook()).map((p) => p.id)).toEqual([page!.id]);
    await deletePage(page!.id);
    await deletePageForever(page!.id);
    expect(await listDeletedPages()).toEqual([]);
  });

  it("purges pages deleted more than 30 days ago", async () => {
    await openNotebook();
    const page = await addPage();
    await deletePage(page.id);
    expect(await purgeExpiredPages(new Date(Date.now() + 10 * 86_400_000))).toBe(0);
    expect(await purgeExpiredPages(new Date(Date.now() + 31 * 86_400_000))).toBe(1);
    expect(await listDeletedPages()).toEqual([]);
  });
});

describe("notebook prefs", () => {
  it("defaults to the Patrick Hand handwriting font at medium size", async () => {
    expect(await loadFreePracticePrefs()).toEqual({
      font: "patrick",
      size: "medium",
      lastPageId: null,
    });
  });

  it("saves font, size and the last page", async () => {
    await saveFreePracticePrefs({ font: "caveat", size: "large", lastPageId: "p2" });
    expect(await loadFreePracticePrefs()).toEqual({
      font: "caveat",
      size: "large",
      lastPageId: "p2",
    });
  });

  it("falls back to defaults for damaged or unknown values", () => {
    expect(parseFreePracticePrefs("{oops")).toEqual({
      font: "patrick",
      size: "medium",
      lastPageId: null,
    });
    expect(parseFreePracticePrefs('{"font":"comic","size":"huge","lastPageId":3}')).toEqual({
      font: "patrick",
      size: "medium",
      lastPageId: null,
    });
  });
});
