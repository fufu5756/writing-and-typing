import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest } from "../../ai/types";
import { AiError } from "../../ai/types";
import {
  ChatSession,
  createMemoryPersistence,
  type ChatMessage,
  type ChatPersistence,
} from "./chatSession";

const chatMock = vi.hoisted(() => ({
  next: [] as Array<(request: ChatRequest) => Promise<{ content: string }>>,
}));

vi.mock("../../ai/chat", () => ({
  chat: (request: ChatRequest) => {
    const impl = chatMock.next.shift();
    return impl ? impl(request) : new Promise(() => undefined);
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

/** 记在内存里的持久化，便于断言写入了什么 */
function mapPersistence(): ChatPersistence {
  const rows = new Map<string, ChatMessage>();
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

function spyPersistence(): ChatPersistence & { updates: number } {
  const inner = mapPersistence();
  const spy = {
    updates: 0,
    load: inner.load,
    append: inner.append,
    remove: inner.remove,
    update: async (id: string, patch: Parameters<ChatPersistence["update"]>[1]) => {
      spy.updates += 1;
      await inner.update(id, patch);
    },
  };
  return spy;
}

beforeEach(() => {
  chatMock.next.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => vi.useRealTimers());

describe("ChatSession", () => {
  it("writes streaming progress at most once a second, then the final state", async () => {
    const persistence = spyPersistence();
    const session = new ChatSession(persistence);
    chatMock.next.push(async (request) => {
      for (let i = 0; i < 10; i++) {
        vi.setSystemTime(Date.now() + 300);
        request.options?.onChunk?.(`${i}`);
      }
      return { content: "0123456789" };
    });
    await session.send("hi", env);
    // 10 段 × 300 ms ≈ 3 秒：中途最多 3 次，加最后 1 次
    expect(persistence.updates).toBeLessThanOrEqual(4);
    expect(persistence.updates).toBeGreaterThanOrEqual(2);
    const { messages } = await persistence.load();
    expect(messages.at(-1)).toMatchObject({ content: "0123456789", status: "done" });
  });

  it("removes an empty reply when stopped before anything arrived", async () => {
    const persistence = mapPersistence();
    const session = new ChatSession(persistence);
    chatMock.next.push(
      (request) =>
        new Promise((_resolve, reject) =>
          request.options?.signal?.addEventListener("abort", () =>
            reject(new AiError("cancelled", "请求已取消")),
          ),
        ),
    );
    const sending = session.send("hi", env);
    await vi.waitFor(() => expect(session.getState().streaming).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    session.stop();
    await sending;
    expect(session.getState().messages.map((m) => m.role)).toEqual(["user"]);
    expect((await persistence.load()).messages.map((m) => m.role)).toEqual(["user"]);
  });

  it("notifies turn listeners only for finished, non-empty replies", async () => {
    const session = new ChatSession();
    const listener = vi.fn();
    session.onTurnComplete(listener);
    chatMock.next.push(async () => {
      throw new AiError("network", "断网");
    });
    await session.send("a", env);
    expect(listener).not.toHaveBeenCalled();
    chatMock.next.push(async (request) => {
      request.options?.onChunk?.("好");
      return { content: "好" };
    });
    await session.send("b", env);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener.mock.calls[0]![0].assistant.content).toBe("好");
  });

  it("keeps images and the quick action on the message and resends both on retry", async () => {
    const persistence = mapPersistence();
    const session = new ChatSession(persistence);
    const buildRequest = vi.fn(env.buildRequest);
    const listener = vi.fn();
    session.onTurnComplete(listener);
    const image = { id: "i1", mimeType: "image/jpeg", dataBase64: "QUJD" };
    chatMock.next.push(async () => {
      throw new AiError("network", "断网");
    });
    await session.send(
      "看图",
      { ...env, buildRequest, supportsImages: true },
      {
        images: [image],
        action: "review",
      },
    );
    expect(buildRequest.mock.calls[0]![0]).toMatchObject({
      text: "看图",
      images: [image],
      action: "review",
      supportsImages: true,
    });
    expect((await persistence.load()).messages[0]).toMatchObject({
      role: "user",
      images: [image],
      action: "review",
    });

    chatMock.next.push(async (request) => {
      request.options?.onChunk?.("好");
      return { content: "好" };
    });
    await session.retry({ ...env, buildRequest, supportsImages: true });
    expect(buildRequest).toHaveBeenCalledTimes(2);
    expect(buildRequest.mock.calls[1]![0]).toMatchObject({ images: [image], action: "review" });
    expect(listener.mock.calls[0]![0].user).toMatchObject({ action: "review", images: [image] });
  });

  it("defers a reload requested while streaming until the reply ends", async () => {
    const persistence = createMemoryPersistence();
    const session = new ChatSession(persistence);
    const load = vi.spyOn(persistence, "load");
    let finish: () => void = () => undefined;
    chatMock.next.push(
      (request) =>
        new Promise((resolve) => {
          finish = () => {
            request.options?.onChunk?.("完");
            resolve({ content: "完" });
          };
        }),
    );
    const sending = session.send("hi", env);
    await vi.waitFor(() => expect(session.getState().messages).toHaveLength(2));
    await session.reload();
    expect(load).not.toHaveBeenCalled();
    finish();
    await sending;
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  });
});
