/**
 * 小说信息、人物、设定输入框的保存器（§16.2.1：关闭窗口、离开页面前强制保存）。
 *
 * 每个输入框一个保存器，登记在模块级注册表里。保存串行执行；输入框卸载时若仍有未保存内容，
 * 保存器留在表中继续尝试，直到写入成功，所以关窗/离开前的 flushAllFieldSavers 不会漏掉它。
 */

export interface FieldSaver {
  readonly label: string;
  /** 用户输入了新内容 */
  setDraft: (value: string) => void;
  /** 外部（数据库）值变化：以它为准，丢弃旧草稿 */
  reset: (value: string) => void;
  /** 有未写入或正在写入的内容 */
  isDirty: () => boolean;
  /** 写入未保存内容并等待完成；失败时抛出，内容保持未保存状态以便重试 */
  flush: () => Promise<void>;
  /** 输入框卸载：干净则注销；仍有未保存内容则留在表中并立即尝试保存 */
  detach: () => Promise<void>;
  /** 放弃未保存的输入（关窗时选了「放弃未保存内容」） */
  discard: () => void;
}

export class FieldSaveError extends Error {
  readonly failures: Array<{ label: string; message: string }>;

  constructor(failures: Array<{ label: string; message: string }>) {
    super(failures.map((f) => `「${f.label}」${f.message}`).join("；"));
    this.name = "FieldSaveError";
    this.failures = failures;
  }
}

const registry = new Set<FieldSaver>();

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createFieldSaver(options: {
  label: string;
  initialValue: string;
  save: (value: string) => Promise<void>;
}): FieldSaver {
  let saved = options.initialValue;
  let draft = options.initialValue;
  let running: Promise<void> = Promise.resolve();
  let inFlight = 0;
  let detached = false;

  const runSave = (): Promise<void> => {
    const task = running.then(async () => {
      const value = draft;
      if (value === saved) return;
      await options.save(value);
      saved = value;
    });
    inFlight += 1;
    running = task
      .catch(() => undefined)
      .finally(() => {
        inFlight -= 1;
      });
    return task;
  };

  const saver: FieldSaver = {
    label: options.label,
    setDraft(value) {
      draft = value;
    },
    reset(value) {
      saved = value;
      draft = value;
    },
    isDirty: () => draft !== saved || inFlight > 0,
    async flush() {
      await runSave();
      if (detached && draft === saved) registry.delete(saver);
    },
    async detach() {
      detached = true;
      if (draft === saved && inFlight === 0) {
        registry.delete(saver);
        return;
      }
      await saver.flush();
    },
    discard() {
      draft = saved;
      if (detached) registry.delete(saver);
    },
  };
  registry.add(saver);
  return saver;
}

/** 写入所有输入框里尚未保存的内容；有任何失败则抛出 FieldSaveError（列出失败的字段） */
export async function flushAllFieldSavers(): Promise<void> {
  const savers = [...registry];
  const results = await Promise.allSettled(savers.map((saver) => saver.flush()));
  const failures = results.flatMap((result, index) =>
    result.status === "rejected"
      ? [{ label: savers[index]!.label, message: messageOf(result.reason) }]
      : [],
  );
  if (failures.length > 0) throw new FieldSaveError(failures);
}

export function hasDirtyFieldSavers(): boolean {
  return [...registry].some((saver) => saver.isDirty());
}

export function discardAllFieldSavers(): void {
  for (const saver of [...registry]) saver.discard();
}

/** 仅供测试 */
export function resetFieldSaversForTests(): void {
  registry.clear();
}

export function registeredFieldSaverCount(): number {
  return registry.size;
}
