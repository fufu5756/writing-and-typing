import { beforeEach, describe, expect, it } from "vitest";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { deletePhrase, insertPhrase, listPhrases, updatePhrase } from "./phraseBookRepository";

describe("ielts phrase book", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });

  it("saves, edits and deletes a phrase", async () => {
    const saved = await insertPhrase({
      category: "vocab",
      content: "significant → substantial",
    });
    expect((await listPhrases()).map((row) => row.content)).toEqual(["significant → substantial"]);

    await updatePhrase(saved.id, {
      category: "pattern",
      content: "It is widely acknowledged that…",
      note: "开头句",
    });
    const [edited] = await listPhrases();
    expect(edited).toMatchObject({
      category: "pattern",
      content: "It is widely acknowledged that…",
      note: "开头句",
    });

    await deletePhrase(saved.id);
    expect(await listPhrases()).toEqual([]);
  });

  it("rejects an empty phrase", async () => {
    await expect(insertPhrase({ category: "mistake", content: "   " })).rejects.toThrow("不能为空");
  });
});
