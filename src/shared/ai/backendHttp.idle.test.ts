import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_IDLE_TIMEOUT_MS } from "../constants";
import { formatAiErrorMessage } from "./types";

type Listener = (event: unknown) => void;

const tauriMock = vi.hoisted(() => {
  class FakeChannel {
    onmessage: Listener = () => undefined;
  }
  const state = {
    channels: [] as FakeChannel[],
    pending: new Map<
      string,
      { resolve: (value: unknown) => void; reject: (error: unknown) => void }
    >(),
    calls: [] as Array<{ command: string; args: Record<string, unknown> }>,
  };
  const invoke = vi.fn((command: string, args: Record<string, unknown> = {}) => {
    state.calls.push({ command, args });
    const requestId = String(args.requestId);
    if (command === "ai_http_cancel") {
      const pending = state.pending.get(requestId);
      state.pending.delete(requestId);
      pending?.reject("AI_REQUEST_CANCELLED: 请求已取消");
      return Promise.resolve(Boolean(pending));
    }
    if (command === "ai_http_stream") {
      state.channels.push(args.onEvent as FakeChannel);
    }
    return new Promise((resolve, reject) => {
      state.pending.set(requestId, { resolve, reject });
    });
  });
  return { FakeChannel, state, invoke };
});

vi.mock("@tauri-apps/api/core", () => ({
  Channel: tauriMock.FakeChannel,
  invoke: tauriMock.invoke,
}));

vi.mock("../utils/isTauri", () => ({
  isTauriRuntime: () => true,
}));

import { backendHttp } from "./backendHttp";

const ok = { status: 200, headers: {}, body: "", proxyMode: "none" };

function callsOf(command: string) {
  return tauriMock.state.calls.filter((c) => c.command === command);
}

function settle<T>(promise: Promise<T>) {
  const result: { value?: T; error?: unknown; done: boolean } = { done: false };
  promise.then(
    (value) => Object.assign(result, { value, done: true }),
    (error: unknown) => Object.assign(result, { error, done: true }),
  );
  return result;
}

describe("backendHttp idle timeout (§16.3: 60 秒无新内容，不按总时长)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    tauriMock.state.channels.length = 0;
    tauriMock.state.pending.clear();
    tauriMock.state.calls.length = 0;
    tauriMock.invoke.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses a 60 second idle window by default", () => {
    expect(AI_IDLE_TIMEOUT_MS).toBe(60_000);
  });

  it("a long stream that keeps sending chunks is never cut off by total duration", async () => {
    const received: string[] = [];
    const result = settle(
      backendHttp({ url: "https://a", onChunk: (chunk) => received.push(chunk) }),
    );
    const channel = tauriMock.state.channels[0]!;
    // 10 分钟，每 50 秒一块：总时长远超 60 秒，但每段空闲都不到 60 秒
    for (let i = 0; i < 12; i += 1) {
      await vi.advanceTimersByTimeAsync(50_000);
      channel.onmessage({ type: "chunk", data: `p${i}` });
    }
    expect(result.done).toBe(false);
    expect(callsOf("ai_http_cancel")).toHaveLength(0);

    const [streamCall] = callsOf("ai_http_stream");
    tauriMock.state.pending.get(String(streamCall?.args.requestId))?.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(result.done).toBe(true);
    expect(result.error).toBeUndefined();
    expect(received).toHaveLength(12);
  });

  it("times out after 60 seconds without any new chunk and cancels the backend request", async () => {
    const received: string[] = [];
    const result = settle(
      backendHttp({ url: "https://a", onChunk: (chunk) => received.push(chunk) }),
    );
    const channel = tauriMock.state.channels[0]!;
    await vi.advanceTimersByTimeAsync(30_000);
    channel.onmessage({ type: "chunk", data: "一段" });

    await vi.advanceTimersByTimeAsync(59_999);
    expect(result.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(result.done).toBe(true);
    expect(result.error).toMatchObject({ code: "timeout" });
    expect(formatAiErrorMessage(result.error)).toContain("超时");

    const [streamCall] = callsOf("ai_http_stream");
    const [cancelCall] = callsOf("ai_http_cancel");
    expect(cancelCall?.args.requestId).toBe(streamCall?.args.requestId);

    channel.onmessage({ type: "chunk", data: "迟到的内容" });
    expect(received).toEqual(["一段"]);
  });

  it("counts the wait before the first chunk as idle time", async () => {
    const result = settle(backendHttp({ url: "https://a", onChunk: () => undefined }));
    await vi.advanceTimersByTimeAsync(AI_IDLE_TIMEOUT_MS);
    expect(result.error).toMatchObject({ code: "timeout" });
    expect(callsOf("ai_http_cancel")).toHaveLength(1);
  });

  it("times out a plain request that gets no response and cancels it", async () => {
    const result = settle(backendHttp({ url: "https://a" }));
    await vi.advanceTimersByTimeAsync(AI_IDLE_TIMEOUT_MS);
    expect(result.error).toMatchObject({ code: "timeout" });
    const [requestCall] = callsOf("ai_http_request");
    const [cancelCall] = callsOf("ai_http_cancel");
    expect(cancelCall?.args.requestId).toBe(requestCall?.args.requestId);
  });

  it("stop wins over a later idle timer, and no timer is left running after completion", async () => {
    const controller = new AbortController();
    const result = settle(
      backendHttp({ url: "https://a", onChunk: () => undefined, signal: controller.signal }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(result.error).toMatchObject({ code: "cancelled" });
    await vi.advanceTimersByTimeAsync(AI_IDLE_TIMEOUT_MS * 2);
    expect(result.error).toMatchObject({ code: "cancelled" });
    expect(callsOf("ai_http_cancel")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honours a custom idle window", async () => {
    const result = settle(backendHttp({ url: "https://a", idleTimeoutMs: 5_000 }));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(result.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(result.error).toMatchObject({ code: "timeout" });
  });
});
