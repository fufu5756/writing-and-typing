import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { createEssay, deleteEssay, deleteEssayForever, saveEssayContent } from "./essayService";
import {
  countChanges,
  diffEssays,
  listEssayVersions,
  saveReviewVersion,
  tokenizeForDiff,
  WORD_DIFF_MAX_CELLS,
} from "./essayVersions";

describe("word diff (§7.3)", () => {
  it("marks replaced, removed and added words", () => {
    const ops = diffEssays("People is happy today.", "People are very happy today.");
    expect(ops).toEqual([
      { type: "same", text: "People " },
      { type: "del", text: "is " },
      { type: "ins", text: "are very " },
      { type: "same", text: "happy today." },
    ]);
    expect(countChanges(ops)).toBe(1);
    expect(
      countChanges(
        diffEssays(
          "It make life more easy. It help people.",
          "It makes life easier. It helps people, too.",
        ),
      ),
    ).toBe(4);
  });

  it("keeps contractions and hyphenated words whole", () => {
    expect(tokenizeForDiff("It's well-known, isn't it?")).toEqual([
      "It's",
      " ",
      "well-known",
      ",",
      " ",
      "isn't",
      " ",
      "it",
      "?",
    ]);
  });

  it("reports identical texts as unchanged and falls back to paragraphs for huge texts", () => {
    expect(countChanges(diffEssays("Same text.", "Same text."))).toBe(0);
    const paragraph = "word ".repeat(2_500);
    const huge = `${paragraph}\n${paragraph}`;
    expect(tokenizeForDiff(huge).length ** 2).toBeGreaterThan(WORD_DIFF_MAX_CELLS);
    const ops = diffEssays(huge, `${paragraph}\nchanged`);
    expect(ops.map((op) => op.type)).toEqual(["same", "del", "ins"]);
  });
});

describe("review versions", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });
  afterEach(() => setDatabaseForTests(null));

  it("saves the text sent with each review, skipping unchanged repeats and free chat", async () => {
    const essay = await createEssay("task2", "Some people think…");
    expect(await saveReviewVersion(essay.id, "review")).toBeNull();

    await saveEssayContent(essay.id, "First draft is here.");
    expect(await saveReviewVersion(essay.id, undefined)).toBeNull();
    expect(await saveReviewVersion(essay.id, "review")).toMatchObject({
      content: "First draft is here.",
      wordCount: 4,
      action: "review",
    });
    expect(await saveReviewVersion(essay.id, "grammar")).toBeNull();

    await saveEssayContent(essay.id, "Second draft is better.");
    await saveReviewVersion(essay.id, "score");
    const versions = await listEssayVersions(essay.id);
    expect(versions.map((v) => v.content)).toEqual([
      "Second draft is better.",
      "First draft is here.",
    ]);

    await deleteEssay(essay.id);
    expect(await listEssayVersions(essay.id)).toHaveLength(2);
    await deleteEssayForever(essay.id);
    expect(await listEssayVersions(essay.id)).toEqual([]);
  });
});
