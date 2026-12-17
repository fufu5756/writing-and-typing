import { beforeEach, describe, expect, it } from "vitest";
import {
  createFieldSaver,
  FieldSaveError,
  flushAllFieldSavers,
  hasDirtyFieldSavers,
  registeredFieldSaverCount,
  resetFieldSaversForTests,
} from "./fieldSaver";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("fieldSaver", () => {
  beforeEach(() => resetFieldSaversForTests());

  it("flushAll writes every unsaved field and resolves only after the writes finish", async () => {
    const written: string[] = [];
    const gate = deferred();
    const title = createFieldSaver({
      label: "标题",
      initialValue: "旧标题",
      save: async (value) => {
        await gate.promise;
        written.push(`标题=${value}`);
      },
    });
    const synopsis = createFieldSaver({
      label: "简介",
      initialValue: "",
      save: async (value) => {
        written.push(`简介=${value}`);
      },
    });
    title.setDraft("新标题");
    synopsis.setDraft("一段简介");
    expect(hasDirtyFieldSavers()).toBe(true);

    let done = false;
    const flushing = flushAllFieldSavers().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    gate.resolve();
    await flushing;
    expect(written.sort()).toEqual(["标题=新标题", "简介=一段简介"]);
    expect(hasDirtyFieldSavers()).toBe(false);
  });

  it("waits for a save that is already in flight instead of skipping it", async () => {
    const gate = deferred();
    let saved = "";
    const saver = createFieldSaver({
      label: "人物·姓名",
      initialValue: "",
      save: async (value) => {
        await gate.promise;
        saved = value;
      },
    });
    saver.setDraft("林月");
    const autosave = saver.flush();
    expect(saver.isDirty()).toBe(true);

    let flushed = false;
    const closing = flushAllFieldSavers().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);
    gate.resolve();
    await Promise.all([autosave, closing]);
    expect(saved).toBe("林月");
  });

  it("reports which fields failed and keeps them unsaved so a later flush retries", async () => {
    let fail = true;
    const attempts: string[] = [];
    const saver = createFieldSaver({
      label: "设定内容",
      initialValue: "",
      save: async (value) => {
        attempts.push(value);
        if (fail) throw new Error("磁盘已满");
      },
    });
    createFieldSaver({ label: "简介", initialValue: "", save: async () => undefined }).setDraft(
      "ok",
    );
    saver.setDraft("魔法体系");

    const error = await flushAllFieldSavers().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FieldSaveError);
    expect((error as FieldSaveError).failures).toEqual([
      { label: "设定内容", message: "磁盘已满" },
    ]);
    expect((error as Error).message).toContain("「设定内容」磁盘已满");
    expect(saver.isDirty()).toBe(true);

    fail = false;
    await flushAllFieldSavers();
    expect(attempts).toEqual(["魔法体系", "魔法体系"]);
    expect(saver.isDirty()).toBe(false);
  });

  it("a field unmounted with unsaved input stays registered until its save succeeds", async () => {
    let fail = true;
    const saver = createFieldSaver({
      label: "背景故事",
      initialValue: "",
      save: async () => {
        if (fail) throw new Error("数据库忙");
      },
    });
    saver.setDraft("出生在海边");
    await expect(saver.detach()).rejects.toThrow("数据库忙");
    expect(registeredFieldSaverCount()).toBe(1);

    await expect(flushAllFieldSavers()).rejects.toBeInstanceOf(FieldSaveError);
    fail = false;
    await flushAllFieldSavers();
    expect(registeredFieldSaverCount()).toBe(0);
  });

  it("a clean field unregisters on unmount; reset drops a stale draft", async () => {
    const saves: string[] = [];
    const saver = createFieldSaver({
      label: "标题",
      initialValue: "A",
      save: async (value) => {
        saves.push(value);
      },
    });
    saver.setDraft("B");
    saver.reset("C");
    expect(saver.isDirty()).toBe(false);
    await saver.detach();
    expect(registeredFieldSaverCount()).toBe(0);
    await flushAllFieldSavers();
    expect(saves).toEqual([]);
  });
});
