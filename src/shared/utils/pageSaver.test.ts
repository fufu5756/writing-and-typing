import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPageSaver, type SaveStatus } from "./pageSaver";

function setup(save = vi.fn(() => Promise.resolve())) {
  const statuses: SaveStatus[] = [];
  const saver = createPageSaver({
    save,
    delayMs: 1000,
    retryMs: 3000,
    onStatus: (status) => statuses.push(status),
  });
  return { saver, save, statuses };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("free practice autosave (§6.2, §16.2.1)", () => {
  it("saves about 1 second after typing stops, only the latest text", async () => {
    const { saver, save, statuses } = setup();
    saver.update("p1", "H");
    await vi.advanceTimersByTimeAsync(500);
    saver.update("p1", "He");
    await vi.advanceTimersByTimeAsync(999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("p1", "He");
    expect(statuses.at(-1)).toBe("saved");
    expect(saver.hasPending()).toBe(false);
  });

  it("waits while the IME is composing and saves after composition ends", async () => {
    const { saver, save } = setup();
    saver.setComposing(true);
    saver.update("p1", "ni");
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    saver.setComposing(false);
    saver.update("p1", "你");
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledWith("p1", "你");
  });

  it("flush writes at once, for every page with unsaved text", async () => {
    const { saver, save } = setup();
    saver.update("p1", "a");
    saver.update("p2", "b");
    await expect(saver.flush()).resolves.toBe(true);
    expect(save.mock.calls).toEqual([
      ["p1", "a"],
      ["p2", "b"],
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("keeps the text after a failed save and retries later", async () => {
    const save = vi
      .fn<(id: string, content: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValue(undefined);
    const { saver, statuses } = setup(save);
    saver.update("p1", "keep me");
    await expect(saver.flush()).resolves.toBe(false);
    expect(statuses.at(-1)).toBe("error");
    expect(saver.hasPending()).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenLastCalledWith("p1", "keep me");
    expect(saver.hasPending()).toBe(false);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("text typed while a save is in flight is saved afterwards, never overwritten by older text", async () => {
    let release!: () => void;
    const save = vi
      .fn<(id: string, content: string) => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
      .mockResolvedValue(undefined);
    const { saver } = setup(save);
    saver.update("p1", "one");
    const first = saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledWith("p1", "one");
    saver.update("p1", "one two");
    release();
    await first;
    expect(saver.hasPending()).toBe(true);
    await saver.flush();
    expect(save).toHaveBeenLastCalledWith("p1", "one two");
    expect(saver.hasPending()).toBe(false);
  });
});
