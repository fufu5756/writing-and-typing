import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryRecoveryBackend,
  discardUnsaved,
  flushUnsaved,
  markSaved,
  parseRecoveryEntry,
  RECOVERY_WRITE_DELAY_MS,
  recordUnsaved,
  runCrashRecovery,
  setRecoveryBackendForTests,
  type RecoveryBackend,
} from "./recoveryJournal";

const target = { key: "novel-chapter-c1", module: "novel", kind: "chapter", targetId: "c1" };
let backend: RecoveryBackend;

async function files() {
  return (await backend.list()).map((file) => parseRecoveryEntry(file.json));
}

beforeEach(() => {
  vi.useFakeTimers();
  backend = createMemoryRecoveryBackend();
  setRecoveryBackendForTests(backend);
});

afterEach(() => {
  setRecoveryBackendForTests(null);
  vi.useRealTimers();
});

describe("recovery record while editing (§16.2.7)", () => {
  it("writes the latest unsaved text shortly after typing stops, before the 1 s autosave", async () => {
    let text = "雨";
    recordUnsaved(target, () => text);
    text = "雨夜";
    recordUnsaved(target, () => text);
    await vi.advanceTimersByTimeAsync(RECOVERY_WRITE_DELAY_MS - 1);
    expect(await files()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    const [entry] = await files();
    expect(entry?.content).toBe("雨夜");
    expect(entry?.module).toBe("novel");
    expect(entry?.targetId).toBe("c1");
  });

  it("removes the record once the same text is in the database, keeps it if typing continued", async () => {
    let text = "第一句";
    recordUnsaved(target, () => text);
    await vi.advanceTimersByTimeAsync(RECOVERY_WRITE_DELAY_MS);
    text = "第一句。第二句";
    recordUnsaved(target, () => text);
    await markSaved(target.key, "第一句");
    await vi.advanceTimersByTimeAsync(RECOVERY_WRITE_DELAY_MS);
    expect((await files())[0]?.content).toBe("第一句。第二句");

    await markSaved(target.key, "第一句。第二句");
    expect(await files()).toEqual([]);
  });

  it("reports whether the unsaved text made it into the record, so closing can offer recovery", async () => {
    recordUnsaved(target, "未保存");
    await expect(flushUnsaved([target.key])).resolves.toBe(true);
    expect((await files())[0]?.content).toBe("未保存");

    setRecoveryBackendForTests({
      ...createMemoryRecoveryBackend(),
      write: async () => {
        throw new Error("disk full");
      },
    });
    recordUnsaved(target, "写不进去");
    await expect(flushUnsaved([target.key])).resolves.toBe(false);
    await expect(flushUnsaved(["never-recorded"])).resolves.toBe(false);
  });

  it("discarding deletes the record so nothing is restored next time", async () => {
    recordUnsaved(target, "不要了");
    await flushUnsaved([target.key]);
    await discardUnsaved(target.key);
    await vi.advanceTimersByTimeAsync(RECOVERY_WRITE_DELAY_MS * 2);
    expect(await files()).toEqual([]);
  });
});

describe("restoring at startup", () => {
  it("hands each record to its module, deletes handled ones and keeps failures for next time", async () => {
    const entry = (key: string, module: string) =>
      JSON.stringify({ ...target, key, module, content: key, editedAt: "2026-12-11T00:00:00Z" });
    await backend.write("a", entry("a", "novel"));
    await backend.write("b", entry("b", "ielts"));
    await backend.write("c", entry("c", "novel"));
    await backend.write("d", entry("d", "gone-module"));
    await backend.write("e", "{half-written");

    const report = await runCrashRecovery({
      novel: async (e) =>
        e.key === "a" ? { status: "restored", label: "《雨城》第一章" } : { status: "skipped" },
      ielts: async () => {
        throw new Error("locked");
      },
    });

    expect(report).toEqual({ restored: ["《雨城》第一章"], failed: ["b"] });
    expect((await backend.list()).map((f) => f.key)).toEqual(["b"]);
  });
});
