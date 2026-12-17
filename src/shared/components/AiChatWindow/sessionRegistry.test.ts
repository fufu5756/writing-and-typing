// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest } from "../../ai/types";
import { AiError } from "../../ai/types";
import { resetCloseHooksForTests, runBeforeCloseHooks } from "../../utils/closeGuard";
import type { ChatMessage, ChatPersistence } from "./chatSession";
import { ChatSessionRegistry } from "./sessionRegistry";

const chatMock = vi.hoisted(() => ({
  requests: [] as ChatRequest[],
}));

vi.mock("../../ai/chat", () => ({
  chat: (request: ChatRequest) => {
    chatMock.requests.push(request);
    return new Promise((_resolve, reject) => {
      request.options?.signal?.addEventListener("abort", () =>
        reject(new AiError("cancelled", "请求已取消")),
      );
    });
  },
}));

const env = {
  provider: "deepseek" as const,
  model: "m",
  apiKey: "k",
  baseUrl: "u",
  contextLimit: 64000,
  confirmThreshold: 0,
  buildRequest: async ({ text }: { text: string }) => ({
    messages: [{ role: "user" as const, content: text }],
  }),
  confirm: async () => true,
  recordUsage: async () => undefined,
};

const stores = new Map<string, Map<string, ChatMessage>>();

function persistenceFor(key: string): ChatPersistence {
  const rows = new Map<string, ChatMessage>();
  stores.set(key, rows);
  return {
    load: async () => ({ messages: [...rows.values()], archivedCount: 0 }),
    append: async (message) => void rows.set(message.id, { ...message }),
    update: async (id, patch) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, ...patch });
    },
    remove: async (ids) => ids.forEach((id) => rows.delete(id)),
  };
}

function saved(key: string) {
  return [...(stores.get(key)?.values() ?? [])].map((m) => ({
    role: m.role,
    content: m.content,
    status: m.status,
  }));
}

/** 向第 index 个请求推送一段流式内容 */
function stream(index: number, text: string) {
  chatMock.requests[index]!.options!.onChunk!(text);
}

let registry: ChatSessionRegistry;

beforeEach(() => {
  chatMock.requests.length = 0;
  stores.clear();
  resetCloseHooksForTests();
  registry = new ChatSessionRegistry({ createPersistence: persistenceFor });
});

afterEach(() => {
  registry.disposeAll();
  resetCloseHooksForTests();
});

async function startReply(key: string, text: string) {
  const session = registry.get(key);
  const sending = session.send(text, env);
  await vi.waitFor(() => expect(chatMock.requests.length).toBeGreaterThan(0));
  return { session, sending };
}

describe("ChatSessionRegistry (same request lifetime as the novel area)", () => {
  it("keeps one session per key and returns the same one later", () => {
    expect(registry.get("essay-a")).toBe(registry.get("essay-a"));
    expect(registry.get("essay-a")).not.toBe(registry.get("essay-b"));
  });

  it("switching to another conversation does not cancel; the reply is saved to its own conversation", async () => {
    const a = await startReply("essay-a", "批改 A");
    // 切换到 B 并在 B 里发消息
    const b = registry.get("essay-b");
    void b.send("问 B", env);
    await vi.waitFor(() => expect(chatMock.requests).toHaveLength(2));
    stream(0, "A 的回复");
    stream(1, "B 的回复");
    expect(a.session.getState().streaming).toBe(true);
    expect(a.session.getState().messages.at(-1)?.content).toBe("A 的回复");
    expect(b.getState().messages.at(-1)?.content).toBe("B 的回复");
    expect(registry.getStreamingKeys()).toEqual(["essay-a", "essay-b"]);
  });

  it("「停止」 only ends that conversation", async () => {
    const a = await startReply("essay-a", "A");
    const b = registry.get("essay-b");
    void b.send("B", env);
    await vi.waitFor(() => expect(chatMock.requests).toHaveLength(2));
    stream(0, "部分");
    a.session.stop();
    await a.sending;
    expect(a.session.getState().streaming).toBe(false);
    expect(b.getState().streaming).toBe(true);
    expect(saved("essay-a").at(-1)).toMatchObject({ content: "部分", status: "stopped" });
    expect(registry.getStreamingKeys()).toEqual(["essay-b"]);
  });

  it("closing the app stops every conversation and saves the partial replies first", async () => {
    const a = await startReply("essay-a", "A");
    const b = registry.get("essay-b");
    void b.send("B", env);
    await vi.waitFor(() => expect(chatMock.requests).toHaveLength(2));
    stream(0, "A 写到一半");
    stream(1, "B 写到一半");

    await expect(runBeforeCloseHooks()).resolves.toEqual([]);

    expect(a.session.getState().streaming).toBe(false);
    expect(b.getState().streaming).toBe(false);
    expect(saved("essay-a")).toEqual([
      { role: "user", content: "A", status: "done" },
      { role: "assistant", content: "A 写到一半", status: "stopped" },
    ]);
    expect(saved("essay-b").at(-1)).toMatchObject({ content: "B 写到一半", status: "stopped" });
  });

  it("runs beforeClose (e.g. aborting background tasks) when the app closes", async () => {
    const beforeClose = vi.fn();
    registry.disposeAll();
    registry = new ChatSessionRegistry({ createPersistence: persistenceFor, beforeClose });
    registry.get("essay-a");
    await runBeforeCloseHooks();
    expect(beforeClose).toHaveBeenCalledOnce();
  });

  it("stops every conversation when the page is hidden or reloaded (browser preview)", async () => {
    const a = await startReply("essay-a", "A");
    window.dispatchEvent(new Event("pagehide"));
    await a.sending;
    expect(a.session.getState().streaming).toBe(false);
  });

  it("tells listeners which conversations are generating", async () => {
    const listener = vi.fn();
    registry.subscribe(listener);
    const a = await startReply("essay-a", "A");
    expect(registry.getStreamingKeys()).toEqual(["essay-a"]);
    a.session.stop();
    await a.sending;
    expect(registry.getStreamingKeys()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("calls onTurnComplete with the key of the conversation that finished, not the one open now", async () => {
    const onTurnComplete = vi.fn();
    registry.disposeAll();
    registry = new ChatSessionRegistry({ createPersistence: persistenceFor, onTurnComplete });
    const a = await startReply("essay-a", "A");
    registry.get("essay-b");
    stream(0, "部分回复");
    // 停止时已有内容，这一轮同样算完成
    a.session.stop();
    await a.sending;
    expect(onTurnComplete).toHaveBeenCalledOnce();
    expect(onTurnComplete.mock.calls[0]![0]).toBe("essay-a");
  });

  it("discard stops and forgets a conversation (essay deleted forever)", async () => {
    const a = await startReply("essay-a", "A");
    registry.discard("essay-a");
    await a.sending;
    expect(registry.has("essay-a")).toBe(false);
    expect(registry.getStreamingKeys()).toEqual([]);
  });
});
