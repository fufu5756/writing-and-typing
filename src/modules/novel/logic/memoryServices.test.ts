import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiMessage } from "../../../shared/ai/types";
import { ChatSession } from "../../../shared/components/AiChatWindow/chatSession";
import { setDatabaseForTests } from "../../../shared/db/client";
import type { SqlDatabase } from "../../../shared/db/migrate";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import { insertChatMessage, listChatMessages } from "../data/chatMessageRepository";
import { getChapterForAi } from "../data/chapterRepository";
import * as chapterService from "./chapterService";
import { createNovelChatPersistence, listArchivedChatRecords } from "./chatHistoryService";
import { USER_LINES_HEADING } from "./coreMemory";
import {
  addAuthorNote,
  compactConversation,
  deleteAuthorNote,
  extractNotesFromTurn,
  getCoreMemory,
  listAuthorNotes,
  listCoreMemoryVersions,
  NothingToCompactError,
  restoreCoreMemoryVersion,
  saveCoreMemoryByUser,
} from "./memoryService";
import * as novelService from "./novelService";
import { listRecycleEntries, restoreRecycleEntry } from "./recycleService";
import { generateChapterSummary, refreshStaleSummaries } from "./summaryService";

const chatMock = vi.hoisted(() => ({
  replies: [] as string[],
  hang: false,
}));

vi.mock("../../../shared/ai/chat", async () => {
  const { AiError } = await vi.importActual<typeof import("../../../shared/ai/types")>(
    "../../../shared/ai/types",
  );
  return {
    chat: (request: { options?: { onChunk?: (t: string) => void; signal?: AbortSignal } }) => {
      if (chatMock.hang) {
        return new Promise((_resolve, reject) => {
          request.options?.signal?.addEventListener("abort", () =>
            reject(new AiError("cancelled", "请求已取消")),
          );
          request.options?.onChunk?.("关窗前写到一半");
        });
      }
      const reply = chatMock.replies.shift() ?? "好的";
      request.options?.onChunk?.(reply);
      return Promise.resolve({ content: reply });
    },
  };
});

let db: SqlDatabase;

beforeEach(async () => {
  db = await useFreshTestDatabase();
  chatMock.replies.length = 0;
  chatMock.hang = false;
});

afterEach(() => setDatabaseForTests(null));

let seq = 0;
async function addMessage(role: "user" | "assistant", content: string, archived = false) {
  seq += 1;
  await insertChatMessage({
    id: `m${seq}`,
    role,
    content,
    status: "done",
    provider: "deepseek",
    model: "deepseek-chat",
    novelId: null,
    chapterId: null,
    archived,
    createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, seq)).toISOString(),
  });
}

const sendEnv = {
  provider: "deepseek" as const,
  model: "deepseek-chat",
  apiKey: "sk",
  baseUrl: "http://mock",
  contextLimit: 64000,
  confirmThreshold: 0,
  buildRequest: async ({ text }: { text: string }) => ({
    messages: [{ role: "user" as const, content: text }],
    meta: { novelId: "n1", chapterId: "c1" },
  }),
  confirm: async () => true,
  recordUsage: async () => undefined,
};

describe("conversation persistence (§5.5.3: 对话永久保存)", () => {
  it("survives a restart: a new session reads the same conversation from the database", async () => {
    const first = new ChatSession(createNovelChatPersistence());
    await first.load();
    chatMock.replies.push("林雨是主角。");
    await first.send("林雨是谁？", sendEnv);

    const restarted = new ChatSession(createNovelChatPersistence());
    await restarted.load();
    const messages = restarted.getState().messages;
    expect(messages.map((m) => [m.role, m.content, m.status])).toEqual([
      ["user", "林雨是谁？", "done"],
      ["assistant", "林雨是主角。", "done"],
    ]);
    const rows = await listChatMessages(null);
    expect(rows[0]).toMatchObject({ novelId: "n1", chapterId: "c1", provider: "deepseek" });
  });

  it("keeps the partial reply when the app closes mid-reply, and marks it stopped after restart", async () => {
    chatMock.hang = true;
    const session = new ChatSession(createNovelChatPersistence());
    await session.load();
    const sending = session.send("续写", sendEnv);
    await vi.waitFor(() =>
      expect(session.getState().messages.at(-1)?.content).toBe("关窗前写到一半"),
    );
    await session.stopAndFlush();
    await sending;

    const rows = await listChatMessages(null);
    expect(rows.at(-1)).toMatchObject({ content: "关窗前写到一半", status: "stopped" });

    // 关窗时来不及写完最后状态：下次启动把残留的「生成中」标为已停止
    await db.execute(
      "UPDATE novel_chat_messages SET status = 'streaming' WHERE role = 'assistant'",
    );
    const restarted = new ChatSession(createNovelChatPersistence());
    await restarted.load();
    expect(restarted.getState().messages.at(-1)).toMatchObject({
      content: "关窗前写到一半",
      status: "stopped",
    });
  });

  it("does not load archived messages into the window but counts them", async () => {
    await addMessage("user", "很早的问题", true);
    await addMessage("assistant", "很早的回答", true);
    await addMessage("user", "最近的问题");
    const session = new ChatSession(createNovelChatPersistence());
    await session.load();
    expect(session.getState().messages.map((m) => m.content)).toEqual(["最近的问题"]);
    expect(session.getState().archivedCount).toBe(2);
  });
});

describe("compaction (§5.5.3 第 7、8 条)", () => {
  it("archives older dialogue, keeps the last rounds, writes a new core memory version and keeps user lines", async () => {
    await saveCoreMemoryByUser("林雨不会游泳");
    for (let i = 1; i <= 6; i++) {
      await addMessage("user", `第${i}轮问题`);
      await addMessage("assistant", `第${i}轮回答`);
    }
    const seen: AiMessage[][] = [];
    const complete = vi.fn(async (messages: AiMessage[]) => {
      seen.push(messages);
      return "周默是林雨的哥哥。";
    });

    const result = await compactConversation({ complete, contextLimit: 64000, keepRounds: 4 });

    expect(result.archived).toBe(4);
    expect(seen[0]![1]!.content).toContain("第1轮问题");
    expect(seen[0]![1]!.content).not.toContain("第3轮问题");
    expect(seen[0]![1]!.content).toContain("林雨不会游泳");
    const memory = await getCoreMemory();
    expect(memory?.reason).toBe("compact");
    expect(memory?.content).toBe(`周默是林雨的哥哥。\n\n${USER_LINES_HEADING}\n林雨不会游泳`);
    expect(result.restoredUserLines).toEqual(["林雨不会游泳"]);

    const active = await listChatMessages(false);
    expect(active.map((m) => m.content)[0]).toBe("第3轮问题");
    const archived = await listArchivedChatRecords();
    expect(archived.map((m) => m.content)).toEqual([
      "第1轮问题",
      "第1轮回答",
      "第2轮问题",
      "第2轮回答",
    ]);
    expect(await listCoreMemoryVersions()).toHaveLength(2);
  });

  it("splits very long old dialogue into several compaction calls", async () => {
    for (let i = 1; i <= 6; i++) {
      await addMessage("user", `问题${i}${"长".repeat(3000)}`);
      await addMessage("assistant", `回答${i}`);
    }
    const complete = vi.fn(async (messages: AiMessage[]) => `记忆到${messages[1]!.content.length}`);
    await compactConversation({ complete, contextLimit: 8000, keepRounds: 1 });
    expect(complete.mock.calls.length).toBeGreaterThan(1);
  });

  it("does nothing and keeps everything when the AI fails", async () => {
    for (let i = 1; i <= 5; i++) {
      await addMessage("user", `问题${i}`);
      await addMessage("assistant", `回答${i}`);
    }
    const complete = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(compactConversation({ complete, contextLimit: 64000 })).rejects.toThrow("network");
    expect(await listArchivedChatRecords()).toHaveLength(0);
    expect(await getCoreMemory()).toBeNull();
  });

  it("refuses when there is no older dialogue", async () => {
    await addMessage("user", "只有一轮");
    await expect(
      compactConversation({ complete: async () => "x", contextLimit: 64000 }),
    ).rejects.toBeInstanceOf(NothingToCompactError);
  });

  it("restores an old version as a new version", async () => {
    const v1 = await saveCoreMemoryByUser("第一版");
    await saveCoreMemoryByUser("第二版");
    await restoreCoreMemoryVersion(v1.id);
    const versions = await listCoreMemoryVersions();
    expect(versions.map((v) => [v.version, v.content, v.reason])).toEqual([
      [3, "第一版", "restore"],
      [2, "第二版", "manual"],
      [1, "第一版", "manual"],
    ]);
  });
});

describe("author notes", () => {
  it("extracts notes after a turn, resolves the novel and chapter, and skips duplicates", async () => {
    const rain = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(rain.id);
    const second = await chapterService.createChapter(rain.id);
    await chapterService.renameChapter(second.id, "旧码头");
    const reply = JSON.stringify({
      notes: [
        {
          content: "旧码头那章让周默出场",
          quote: "旧码头那章让周默出场",
          novel: "长夜",
          chapter: "旧码头",
        },
        { content: "旧码头那章让周默出场", quote: "", novel: "", chapter: "" },
      ],
    });
    const added = await extractNotesFromTurn({
      complete: async () => reply,
      userText: "旧码头那章让周默出场",
      assistantText: "好的",
      messageId: "m-user",
      novelId: rain.id,
      chapterId: first!.id,
      currentNovelTitle: "长夜",
      currentChapterLabel: "第1章",
    });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      novelId: rain.id,
      chapterId: second.id,
      source: "auto",
      status: "open",
      messageId: "m-user",
    });

    const again = await extractNotesFromTurn({
      complete: async () => reply,
      userText: "再说一次",
      assistantText: "",
      messageId: "m2",
      novelId: rain.id,
      chapterId: first!.id,
      currentNovelTitle: "长夜",
      currentChapterLabel: null,
    });
    expect(again).toHaveLength(0);
  });

  it("moves deleted notes to the recycle bin and restores them", async () => {
    const note = await addAuthorNote({
      novelId: null,
      chapterId: null,
      content: "不要写得太煽情",
      originalQuote: "",
      status: "open",
    });
    await deleteAuthorNote(note.id, null);
    expect(await listAuthorNotes()).toHaveLength(0);
    const [entry] = await listRecycleEntries();
    expect(entry).toMatchObject({ itemType: "author_note", title: "不要写得太煽情" });
    await restoreRecycleEntry(entry!.id);
    expect((await listAuthorNotes()).map((n) => n.content)).toEqual(["不要写得太煽情"]);
  });
});

describe("chapter summaries", () => {
  it("writes the summary and clears the stale flag only if the text did not change meanwhile", async () => {
    const rain = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(rain.id);
    await chapterService.saveChapterContent(rain.id, first!.id, "林雨推开了门。");

    const outcome = await generateChapterSummary({
      chapterId: first!.id,
      complete: async (messages) => {
        expect(messages[0]!.content).toContain("不得编造");
        expect(messages[1]!.content).toContain("林雨推开了门。");
        return "林雨出门。";
      },
      contextLimit: 64000,
    });
    expect(outcome).toBe("updated");
    expect(await getChapterForAi(first!.id)).toMatchObject({
      summary: "林雨出门。",
      summaryStale: false,
    });

    await chapterService.saveChapterContent(rain.id, first!.id, "林雨推开了门，又关上。");
    const changed = await generateChapterSummary({
      chapterId: first!.id,
      complete: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        await chapterService.saveChapterContent(rain.id, first!.id, "生成期间又改了");
        return "过时的摘要";
      },
      contextLimit: 64000,
    });
    expect(changed).toBe("changed");
    expect(await getChapterForAi(first!.id)).toMatchObject({ summaryStale: true });
  });

  it("only refreshes chapters idle for two minutes", async () => {
    const rain = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(rain.id);
    await chapterService.saveChapterContent(rain.id, first!.id, "正文");
    const complete = vi.fn(async () => "摘要");
    expect(await refreshStaleSummaries({ complete, contextLimit: 64000 })).toBe(0);
    expect(
      await refreshStaleSummaries({ complete, contextLimit: 64000, now: Date.now() + 3 * 60_000 }),
    ).toBe(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("summarizes very long chapters in parts and merges them", async () => {
    const rain = await novelService.createNovel("长夜");
    const [first] = await chapterService.listChapters(rain.id);
    const long = Array.from({ length: 12 }, (_, i) => `第${i}段${"字".repeat(600)}`).join("\n");
    await chapterService.saveChapterContent(rain.id, first!.id, long);
    const complete = vi.fn(async () => "分段摘要");
    await generateChapterSummary({ chapterId: first!.id, complete, contextLimit: 4000 });
    expect(complete.mock.calls.length).toBeGreaterThan(2);
    const lastCall = complete.mock.calls.at(-1) as unknown as [AiMessage[]];
    expect(lastCall[0][1]!.content).toContain("合并");
  });
});
