import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiError } from "./types";

type Listener = (event: unknown) => void;

const tauriMock = vi.hoisted(() => {
  class FakeChannel {
    onmessage: Listener = () => undefined;
  }
  const state = {
    channels: [] as FakeChannel[],
    pending: new Map<string, { reject: (error: unknown) => void }>(),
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
    return new Promise((_resolve, reject) => {
      state.pending.set(requestId, { reject });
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

function callsOf(command: string) {
  return tauriMock.state.calls.filter((c) => c.command === command);
}

describe("backendHttp cancellation", () => {
  beforeEach(() => {
    tauriMock.state.channels.length = 0;
    tauriMock.state.pending.clear();
    tauriMock.state.calls.length = 0;
    tauriMock.invoke.mockClear();
  });

  it("aborting a stream invokes ai_http_cancel with the same request id and drops later chunks", async () => {
    const controller = new AbortController();
    const received: string[] = [];
    const promise = backendHttp({
      url: "https://api.example.com/chat",
      body: "{}",
      signal: controller.signal,
      onChunk: (chunk) => received.push(chunk),
    });

    const [streamCall] = callsOf("ai_http_stream");
    const channel = tauriMock.state.channels[0];
    expect(streamCall).toBeDefined();
    channel?.onmessage({ type: "chunk", data: "before" });

    controller.abort();
    channel?.onmessage({ type: "chunk", data: "after" });

    await expect(promise).rejects.toMatchObject({ code: "cancelled" });
    const [cancelCall] = callsOf("ai_http_cancel");
    expect(cancelCall?.args.requestId).toBe(streamCall?.args.requestId);
    expect(received).toEqual(["before"]);
  });

  it("aborting a plain request cancels it in the backend", async () => {
    const controller = new AbortController();
    const promise = backendHttp({
      url: "https://api.example.com/chat",
      body: "{}",
      signal: controller.signal,
    });

    controller.abort();

    await expect(promise).rejects.toBeInstanceOf(AiError);
    await expect(promise).rejects.toMatchObject({ code: "cancelled" });
    const [requestCall] = callsOf("ai_http_request");
    const [cancelCall] = callsOf("ai_http_cancel");
    expect(cancelCall?.args.requestId).toBe(requestCall?.args.requestId);
  });

  it("gives every request a distinct id", async () => {
    const first = new AbortController();
    const second = new AbortController();
    const p1 = backendHttp({ url: "https://a", signal: first.signal });
    const p2 = backendHttp({ url: "https://b", signal: second.signal });
    first.abort();
    second.abort();
    await Promise.allSettled([p1, p2]);
    const ids = callsOf("ai_http_request").map((c) => c.args.requestId);
    expect(new Set(ids).size).toBe(2);
  });

  it("never calls the backend when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      backendHttp({ url: "https://a", signal: controller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(tauriMock.invoke).not.toHaveBeenCalled();
  });

  it("maps backend cancelled errors to AiError cancelled", async () => {
    const promise = backendHttp({ url: "https://a" });
    const [requestCall] = callsOf("ai_http_request");
    tauriMock.state.pending
      .get(String(requestCall?.args.requestId))
      ?.reject("AI_REQUEST_CANCELLED: 请求已取消");
    await expect(promise).rejects.toMatchObject({ code: "cancelled" });
  });
});
