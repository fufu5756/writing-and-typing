import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { getRewrite, saveRewriteContent } from "../data/rewriteRepository";
import { COMPARE_REWRITE_ACTION, REWRITE_ACTION_MARK } from "./aiPrompt";
import { buildIeltsRequest } from "./contextAssembly";
import { createEssay, getEssay, saveEssayContent } from "./essayService";
import { restoreIeltsEntry } from "./crashRecovery";
import { listScoreRecords, recordTurn } from "./scoreService";
import { firstAttemptScores } from "./scoreService";

const SCORE = "【评分】总分=6；TR=6；CC=6；LR=6；GRA=6";

beforeEach(async () => {
  await useFreshTestDatabase();
});

afterEach(() => {
  setDatabaseForTests(null);
});

describe("essay rewrite", () => {
  it("saves the rewrite without changing the original essay", async () => {
    const essay = await createEssay("task2", "Topic");
    await saveEssayContent(essay.id, "Original paragraph.");
    await saveRewriteContent(essay.id, "Rewritten paragraph.");
    expect((await getEssay(essay.id))?.content).toBe("Original paragraph.");
    expect((await getRewrite(essay.id))?.content).toBe("Rewritten paragraph.");
  });

  it("restores an unsaved rewrite and leaves the original alone", async () => {
    const essay = await createEssay("task2", "Topic");
    await saveEssayContent(essay.id, "Original.");
    await saveRewriteContent(essay.id, "Saved rewrite.");
    const outcome = await restoreIeltsEntry({
      key: "k",
      module: "ielts",
      kind: "rewrite",
      targetId: essay.id,
      content: "Unsaved rewrite.",
      editedAt: "2999-01-01T00:00:00.000Z",
    });
    expect(outcome.status).toBe("restored");
    expect((await getRewrite(essay.id))?.content).toBe("Unsaved rewrite.");
    expect((await getEssay(essay.id))?.content).toBe("Original.");
  });

  it("records a rewrite score separately and keeps it out of the first-attempt list", async () => {
    const essay = await createEssay("task2", "Topic");
    await recordTurn({ essayId: essay.id, action: "score", assistantId: "a1", reply: SCORE });
    await recordTurn({
      essayId: essay.id,
      action: `score${REWRITE_ACTION_MARK}`,
      assistantId: "a2",
      reply: "【评分】总分=6.5；TR=6.5；CC=6.5；LR=6.5；GRA=6.5",
    });
    const records = await listScoreRecords();
    expect(records).toHaveLength(2);
    expect(records.find((r) => !r.isRewrite)).toMatchObject({ overall: 6, isRewrite: false });
    expect(records.find((r) => r.isRewrite)).toMatchObject({ overall: 6.5, isRewrite: true });
    expect(firstAttemptScores(records).map((r) => r.overall)).toEqual([6]);
  });

  it("puts the original, the last review and the rewrite into the compare request", async () => {
    const essay = await createEssay("task2", "Some people think");
    await saveEssayContent(essay.id, "Original essay text.");
    await saveRewriteContent(essay.id, "Rewritten essay text.");
    const plan = await buildIeltsRequest(essay.id, {
      text: "请对比",
      history: [
        {
          id: "u1",
          role: "user",
          content: "请全面批改",
          status: "done",
          createdAt: "t",
          action: "review",
        },
        {
          id: "a1",
          role: "assistant",
          content: "上次批改：注意冠词。",
          status: "done",
          createdAt: "t",
          action: "review",
        },
      ],
      contextLimit: 64_000,
      images: [],
      action: COMPARE_REWRITE_ACTION,
      supportsImages: false,
    });
    const sent = plan.messages.map((m) => m.content).join("\n");
    expect(sent).toContain("Original essay text.");
    expect(sent).toContain("上次批改：注意冠词。");
    expect(sent).toContain("Rewritten essay text.");
    expect(plan.label).toContain("原稿");
  });
});
