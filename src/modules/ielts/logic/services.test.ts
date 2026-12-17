import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiMessage } from "../../../shared/ai/types";
import type { ChatImage, ChatMessage } from "../../../shared/components/AiChatWindow/chatSession";
import { setDatabaseForTests } from "../../../shared/db/client";
import type { SqlDatabase } from "../../../shared/db/migrate";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { readIeltsImageFile } from "../../../shared/files/appFiles";
import * as chatRepo from "../data/chatRepository";
import { getLatestEssayMemory } from "../data/memoryRepository";
import { IELTS_SYSTEM_PROMPT } from "./aiPrompt";
import { createIeltsChatPersistence, loadActiveMessages } from "./chatPersistence";
import { buildIeltsRequest } from "./contextAssembly";
import * as essayService from "./essayService";
import { compactEssayConversation, NothingToCompactError } from "./memoryService";
import * as profileService from "./profileService";
import { listScoreRecords, recordTurn } from "./scoreService";
import { USER_LINES_HEADING } from "./userLines";

let db: SqlDatabase;

beforeEach(async () => {
  db = await useFreshTestDatabase();
});

afterEach(() => setDatabaseForTests(null));

const SCORE_REPLY = "总体评价……\n【评分】总分=6.5；TR=6；CC=6.5；LR=6；GRA=7";
const image = (id: string): ChatImage => ({ id, mimeType: "image/jpeg", dataBase64: `data-${id}` });

let clock = 0;
function message(id: string, role: "user" | "assistant", content: string, images?: ChatImage[]) {
  clock += 1;
  return {
    id,
    role,
    content,
    status: "done",
    createdAt: new Date(Date.UTC(2026, 11, 11, 0, 0, clock)).toISOString(),
    ...(images ? { images } : {}),
  } satisfies ChatMessage;
}

describe("essays", () => {
  it("creates, saves with a word count, renames and lists essays", async () => {
    const essay = await essayService.createEssay("task2", "  Some people think...  ");
    await essayService.saveEssayContent(essay.id, "It is a well-known fact.");
    await essayService.renameEssay(essay.id, "城市化");
    const [summary] = await essayService.listEssays();
    expect(summary).toMatchObject({
      title: "城市化",
      topic: "Some people think...",
      taskType: "task2",
      wordCount: 5,
    });
    expect(summary).not.toHaveProperty("content");
    expect(await essayService.countEssays()).toBe(1);
  });

  it("deleting moves an essay to 最近删除 and keeps its scores marked 作文已删除; restoring clears the mark", async () => {
    const essay = await essayService.createEssay("task1", "The chart shows");
    await recordTurn({ essayId: essay.id, action: "score", assistantId: "a1", reply: SCORE_REPLY });

    await essayService.deleteEssay(essay.id);
    expect(await essayService.listEssays()).toEqual([]);
    expect((await essayService.listDeletedEssays()).map((e) => e.id)).toEqual([essay.id]);
    expect((await listScoreRecords())[0]).toMatchObject({ essayDeleted: true, overall: 6.5 });

    await essayService.restoreEssay(essay.id);
    expect((await essayService.listEssays()).map((e) => e.id)).toEqual([essay.id]);
    expect((await listScoreRecords())[0]?.essayDeleted).toBe(false);
  });

  it("deleting forever removes the chat, images and memory but keeps score records", async () => {
    const essay = await essayService.createEssay("task1", "The chart shows");
    const persistence = createIeltsChatPersistence(essay.id);
    await persistence.append(message("u1", "user", "看图", [image("img1")]), {});
    await recordTurn({
      essayId: essay.id,
      action: "review",
      assistantId: "a1",
      reply: SCORE_REPLY,
    });
    expect(await readIeltsImageFile("img-img1.jpg")).toBe("data-img1");

    await essayService.deleteEssay(essay.id);
    await essayService.deleteEssayForever(essay.id);
    expect(await essayService.listDeletedEssays()).toEqual([]);
    expect(await chatRepo.listChatMessages(essay.id, true)).toEqual([]);
    expect(await chatRepo.listChatImagesOfEssay(essay.id)).toEqual([]);
    expect(await readIeltsImageFile("img-img1.jpg")).toBeNull();
    expect(await listScoreRecords()).toMatchObject([
      { essayDeleted: true, essayLabel: "The chart shows" },
    ]);
  });

  it("purges essays deleted more than 30 days ago on startup", async () => {
    const old = await essayService.createEssay("task2", "old");
    const recent = await essayService.createEssay("task2", "recent");
    await essayService.deleteEssay(old.id);
    await essayService.deleteEssay(recent.id);
    await db.execute(
      "UPDATE ielts_essays SET deleted_at = '2026-10-01T00:00:00.000Z' WHERE id = $1",
      [old.id],
    );
    expect(await essayService.purgeExpiredEssays(new Date("2026-12-11T00:00:00.000Z"))).toBe(1);
    expect((await essayService.listDeletedEssays()).map((e) => e.id)).toEqual([recent.id]);
    expect(
      essayService.daysUntilPurge("2026-12-01T00:00:00.000Z", new Date("2026-12-11T00:00:00.000Z")),
    ).toBe(20);
  });
});

describe("score records", () => {
  it("records a score once per reply, only for 全面批改 and 评估分数", async () => {
    const essay = await essayService.createEssay("task2", "topic");
    expect(
      await recordTurn({
        essayId: essay.id,
        action: undefined,
        assistantId: "a0",
        reply: SCORE_REPLY,
      }),
    ).toBeNull();
    expect(
      await recordTurn({
        essayId: essay.id,
        action: "grammar",
        assistantId: "a1",
        reply: SCORE_REPLY,
      }),
    ).toBeNull();
    expect((await essayService.getEssay(essay.id))?.reviewedAt).toBeTruthy();

    const first = await recordTurn({
      essayId: essay.id,
      action: "score",
      assistantId: "a2",
      reply: SCORE_REPLY,
    });
    expect(first).toMatchObject({
      overall: 6.5,
      taskResponse: 6,
      grammaticalRange: 7,
      taskType: "task2",
    });
    expect(
      await recordTurn({
        essayId: essay.id,
        action: "score",
        assistantId: "a2",
        reply: SCORE_REPLY,
      }),
    ).toBeNull();
    expect(
      await recordTurn({
        essayId: essay.id,
        action: "review",
        assistantId: "a3",
        reply: "没有分数",
      }),
    ).toBeNull();
    expect(await listScoreRecords()).toHaveLength(1);
  });

  it("keeps the essay label in sync when the essay is renamed", async () => {
    const essay = await essayService.createEssay("task2", "topic");
    await recordTurn({ essayId: essay.id, action: "score", assistantId: "a1", reply: SCORE_REPLY });
    await essayService.renameEssay(essay.id, "环保");
    expect((await listScoreRecords())[0]?.essayLabel).toBe("环保");
  });
});

describe("level profile", () => {
  const aiReturns = (text: string) => vi.fn(async (_messages: AiMessage[]) => text);
  const turn = {
    taskType: "task2" as const,
    essayLabel: "环保",
    userText: "全面批改",
    assistantText: SCORE_REPLY,
    scoreLine: "【评分】总分=6.5；TR=6；CC=6.5；LR=6；GRA=7",
    today: "2026-12-11",
  };

  it("saves my edits as a new version and remembers which lines I wrote", async () => {
    await profileService.saveProfileByUser("我的目标是 7 分", 7);
    const latest = await profileService.getProfile();
    expect(latest).toMatchObject({
      version: 1,
      targetBand: 7,
      userLines: ["我的目标是 7 分"],
      reason: "manual",
    });
    expect(profileService.parseTargetBand("6.5")).toBe(6.5);
    expect(profileService.parseTargetBand("")).toBeNull();
    expect(profileService.parseTargetBand("6.3")).toBe("invalid");
    expect(profileService.parseTargetBand("10")).toBe("invalid");
  });

  it("AI updates keep my lines and the target band; 无变化 makes no new version", async () => {
    await profileService.saveProfileByUser("不要太客气", 7);
    const updated = await profileService.updateProfileFromTurn({
      ...turn,
      complete: aiReturns(
        "<summary>记录了冠词错误</summary><profile>【反复出现的错误】\n- 冠词｜1 次</profile>",
      ),
    });
    expect(updated?.content).toBe(
      `【反复出现的错误】\n- 冠词｜1 次\n\n${USER_LINES_HEADING}\n不要太客气`,
    );
    expect(updated).toMatchObject({
      reason: "auto",
      targetBand: 7,
      summary: "记录了冠词错误",
      version: 2,
    });

    expect(
      await profileService.updateProfileFromTurn({
        ...turn,
        complete: aiReturns("<summary>无变化</summary>"),
      }),
    ).toBeNull();
    expect((await profileService.listProfileVersions()).length).toBe(2);
  });

  it("the update request contains the current profile, my lines and this turn", async () => {
    await profileService.saveProfileByUser("我的目标是 7 分", 7);
    const complete = aiReturns("<summary>无变化</summary>");
    await profileService.updateProfileFromTurn({ ...turn, complete });
    const sent = complete.mock.calls[0]![0].map((m) => m.content).join("\n");
    for (const part of ["我的目标是 7 分", "环保", "全面批改", "【评分】总分=6.5"]) {
      expect(sent).toContain(part);
    }
  });

  it("undo restores the previous version unless the profile changed afterwards", async () => {
    await profileService.saveProfileByUser("第一版", null);
    const auto = await profileService.updateProfileFromTurn({
      ...turn,
      complete: aiReturns("<summary>更新</summary><profile>第二版</profile>"),
    });
    await profileService.undoProfileUpdate(auto!.id);
    expect(await profileService.getProfile()).toMatchObject({
      content: "第一版",
      reason: "undo",
      version: 3,
    });
    await expect(profileService.undoProfileUpdate(auto!.id)).rejects.toBeInstanceOf(
      profileService.ProfileChangedError,
    );
  });

  it("「记住这条」 adds a line that later AI updates must keep, and restore makes a new version", async () => {
    const remembered = await profileService.rememberInProfile("I always forget\n articles");
    expect(remembered.content).toBe("- 记住：I always forget articles");
    expect(remembered.userLines).toEqual(["- 记住：I always forget articles"]);

    await profileService.updateProfileFromTurn({
      ...turn,
      complete: aiReturns("<summary>新</summary><profile>全新的档案</profile>"),
    });
    expect((await profileService.getProfile())?.content).toContain(
      "- 记住：I always forget articles",
    );

    const restored = await profileService.restoreProfileVersion(remembered.id);
    expect(restored).toMatchObject({ content: remembered.content, reason: "restore", version: 3 });
  });
});

describe("chat persistence with images", () => {
  it("saves messages and their images, loads them back and deletes both", async () => {
    const essay = await essayService.createEssay("task1", "The chart");
    const persistence = createIeltsChatPersistence(essay.id);
    await persistence.append(message("u1", "user", "看这张图", [image("i1"), image("i2")]), {});
    await persistence.append({ ...message("a1", "assistant", ""), status: "streaming" }, {});
    await persistence.update("a1", { content: "部分回复" });

    const loaded = await persistence.load();
    expect(
      loaded.messages.map((m) => [m.id, m.status, m.images?.map((i) => i.dataBase64)]),
    ).toEqual([
      ["u1", "done", ["data-i1", "data-i2"]],
      ["a1", "stopped", undefined],
    ]);

    await persistence.remove(["u1", "a1"]);
    expect(await loadActiveMessages(essay.id)).toEqual([]);
    expect(await readIeltsImageFile("img-i1.jpg")).toBeNull();
  });

  it("conversations are kept per essay", async () => {
    const a = await essayService.createEssay("task2", "A");
    const b = await essayService.createEssay("task2", "B");
    await createIeltsChatPersistence(a.id).append(message("u1", "user", "关于 A"), {});
    expect((await createIeltsChatPersistence(b.id).load()).messages).toEqual([]);
  });
});

describe("context assembly (§7.5 第 7 条)", () => {
  async function setup() {
    const essay = await essayService.createEssay("task1", "The graph shows");
    await essayService.saveEssayContent(essay.id, "The graph shows three lines.");
    return essay;
  }

  const input = (over: Partial<Parameters<typeof buildIeltsRequest>[1]> = {}) => ({
    text: "全面批改",
    history: [],
    contextLimit: 64_000,
    images: [],
    supportsImages: true,
    ...over,
  });

  it("orders: system prompt, profile, scores, essay, memory, history, then my message", async () => {
    const essay = await setup();
    await profileService.saveProfileByUser("【反复出现的错误】\n- 冠词", 7);
    await recordTurn({ essayId: essay.id, action: "score", assistantId: "s1", reply: SCORE_REPLY });
    await db.execute(
      "INSERT INTO ielts_essay_memory (id, essay_id, version, content, created_at) VALUES ('m1', $1, 1, '已经讲过冠词', 't')",
      [essay.id],
    );
    const plan = await buildIeltsRequest(
      essay.id,
      input({
        history: [message("u0", "user", "上一问"), message("a0", "assistant", "上一答")],
        action: "review",
      }),
    );
    const contents = plan.messages.map((m) => m.content);
    expect(contents[0]).toBe(IELTS_SYSTEM_PROMPT);
    expect(contents[1]).toContain("- 冠词");
    expect(contents[1]).toContain("目标分数：7");
    expect(contents[2]).toContain("总分 6.5");
    expect(contents[3]).toContain("Task 1（要求至少 150 词）");
    expect(contents[3]).toContain("正文（5 词）");
    expect(contents[4]).toContain("已经讲过冠词");
    expect(contents.slice(5, 7)).toEqual(["上一问", "上一答"]);
    expect(contents[7]).toContain("全面批改");
    expect(contents[7]).toContain("逐句错误列表");
    expect(plan.label).toContain("水平档案");
    expect(plan.label).toContain("最近 1 次分数");
  });

  it("tells the AI the profile is empty on the first assessment", async () => {
    const essay = await setup();
    const plan = await buildIeltsRequest(essay.id, input());
    expect(plan.messages[1]!.content).toContain("这是第一次评估");
    expect(plan.messages[2]!.content).toContain("暂无分数记录");
    expect(plan.label).toContain("水平档案（空）");
  });

  it("keeps the profile, essay and scores and drops the oldest chat when space runs out", async () => {
    const essay = await setup();
    await profileService.saveProfileByUser("PROFILE-KEEP", null);
    const long = "x".repeat(4000);
    const history = Array.from({ length: 10 }, (_, i) =>
      message(`m${i}`, i % 2 ? "assistant" : "user", `${i}:${long}`),
    );
    const plan = await buildIeltsRequest(essay.id, input({ history, contextLimit: 8000 }));
    const text = plan.messages.map((m) => m.content).join("\n");
    expect(text).toContain("PROFILE-KEEP");
    expect(text).toContain("The graph shows three lines.");
    expect(text).toContain("【最近的分数记录】");
    expect(text).not.toContain(`0:${long}`);
    expect(text).toContain(`9:${long}`);
    expect(plan.label).toMatch(/较早的 \d+ 条对话放不下，已省略/);
  });

  it("sends earlier images every time, including archived ones and ones on dropped messages", async () => {
    const essay = await setup();
    const persistence = createIeltsChatPersistence(essay.id);
    await persistence.append(message("u-old", "user", "旧图", [image("old")]), {});
    await chatRepo.archiveChatMessages(["u-old"]);
    const history = [
      message("u1", "user", `1:${"x".repeat(8000)}`, [image("dropped")]),
      message("a1", "assistant", "ok"),
    ];
    const plan = await buildIeltsRequest(
      essay.id,
      input({ history, images: [image("new")], contextLimit: 6000 }),
    );
    const last = plan.messages.at(-1)!;
    expect(last.images?.map((i) => i.dataBase64)).toEqual(["data-old", "data-dropped", "data-new"]);
    expect(last.content).toContain("前 2 张是这篇作文之前对话里发过的图片");
    expect(plan.label).toContain("图片 3 张");
  });

  it("does not send images to a model that cannot see them, and says so", async () => {
    const essay = await setup();
    const plan = await buildIeltsRequest(
      essay.id,
      input({ history: [message("u1", "user", "图", [image("i1")])], supportsImages: false }),
    );
    expect(plan.messages.some((m) => m.images?.length)).toBe(false);
    expect(plan.messages.map((m) => m.content).join("\n")).toContain("当前模型不支持看图");
    expect(plan.label).toContain("之前的 1 张图片未发送");
  });

  it("does not include images or chat from another essay", async () => {
    const essay = await setup();
    const other = await essayService.createEssay("task2", "other");
    await createIeltsChatPersistence(other.id).append(
      message("u9", "user", "别的作文", [image("x")]),
      {},
    );
    const plan = await buildIeltsRequest(essay.id, input());
    expect(plan.messages.some((m) => m.images?.length)).toBe(false);
    expect(plan.messages.map((m) => m.content).join("\n")).not.toContain("别的作文");
  });
});

describe("per-essay compaction", () => {
  it("summarises older rounds into the essay memory and archives only those messages", async () => {
    const essay = await essayService.createEssay("task2", "topic");
    const persistence = createIeltsChatPersistence(essay.id);
    for (let i = 0; i < 5; i += 1) {
      await persistence.append(message(`u${i}`, "user", `问${i}`), {});
      await persistence.append(message(`a${i}`, "assistant", `答${i}`), {});
    }
    const complete = vi.fn(async (_messages: AiMessage[]) => "主要问题：冠词");
    expect(
      await compactEssayConversation({
        essayId: essay.id,
        complete,
        contextLimit: 64_000,
        keepRounds: 3,
      }),
    ).toEqual({
      archived: 4,
    });
    expect(complete.mock.calls[0]![0].map((m) => m.content).join("\n")).toContain("问0");
    expect((await getLatestEssayMemory(essay.id))?.content).toBe("主要问题：冠词");
    expect((await loadActiveMessages(essay.id)).map((m) => m.id)).toEqual([
      "u2",
      "a2",
      "u3",
      "a3",
      "u4",
      "a4",
    ]);
    expect(await chatRepo.countArchivedMessages(essay.id)).toBe(4);

    await expect(
      compactEssayConversation({
        essayId: essay.id,
        complete,
        contextLimit: 64_000,
        keepRounds: 3,
      }),
    ).rejects.toBeInstanceOf(NothingToCompactError);
  });
});
