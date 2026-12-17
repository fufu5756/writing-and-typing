import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosaveScheduler } from "./autosaveScheduler";

describe("autosave scheduler", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves once, 1 second after the last change", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const scheduler = createAutosaveScheduler({ save, isComposing: () => false });
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(600);
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(600);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(save).toHaveBeenCalledTimes(1);
    expect(scheduler.hasPending()).toBe(false);
  });

  it("waits while the IME is composing", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    let composing = true;
    const scheduler = createAutosaveScheduler({ save, isComposing: () => composing });
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(3000);
    expect(save).not.toHaveBeenCalled();
    composing = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("flush saves pending changes immediately and is a no-op otherwise", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const scheduler = createAutosaveScheduler({ save, isComposing: () => false });
    await scheduler.flush();
    expect(save).not.toHaveBeenCalled();
    scheduler.schedule();
    await scheduler.flush();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps saving after a failed save and serialises saves", async () => {
    const order: string[] = [];
    let call = 0;
    const save = vi.fn(async () => {
      call += 1;
      const current = call;
      order.push(`start${current}`);
      await Promise.resolve();
      order.push(`end${current}`);
      if (current === 1) throw new Error("disk busy");
    });
    const scheduler = createAutosaveScheduler({ save, isComposing: () => false });
    scheduler.schedule();
    const first = scheduler.flush().catch(() => "failed");
    scheduler.schedule();
    const second = scheduler.flush();
    expect(await first).toBe("failed");
    await second;
    expect(order).toEqual(["start1", "end1", "start2", "end2"]);
  });
});
