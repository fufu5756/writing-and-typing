import { AUTOSAVE_DELAY_MS } from "../constants";

export interface AutosaveSchedulerOptions {
  save: () => Promise<void>;
  /** 拼音组合输入中返回 true：推迟保存，避免把未上屏的拼音写进正文（§16.4） */
  isComposing: () => boolean;
  delayMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface AutosaveScheduler {
  /** 内容变化时调用：停止输入 delayMs 后保存 */
  schedule: () => void;
  /** 立即保存未保存的内容（切换章节、离开页面、关闭窗口、Ctrl+S） */
  flush: () => Promise<void>;
  hasPending: () => boolean;
  /** 放弃待保存的内容（关窗时选了「放弃未保存内容」） */
  cancel: () => void;
  dispose: () => void;
}

/**
 * §5.4 / §16.2.1 自动保存调度。保存串行执行，flush 会等待进行中的保存完成。
 */
export function createAutosaveScheduler(options: AutosaveSchedulerOptions): AutosaveScheduler {
  const delayMs = options.delayMs ?? AUTOSAVE_DELAY_MS;
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer =
    options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let pending = false;
  let running: Promise<void> = Promise.resolve();

  const runSave = (): Promise<void> => {
    pending = false;
    running = running.then(options.save, options.save);
    return running;
  };

  const onTimer = () => {
    timer = null;
    if (!pending) return;
    if (options.isComposing()) {
      timer = setTimer(onTimer, delayMs);
      return;
    }
    void runSave();
  };

  return {
    schedule() {
      pending = true;
      if (timer !== null) clearTimer(timer);
      timer = setTimer(onTimer, delayMs);
    },
    async flush() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (pending) await runSave();
      else await running;
    },
    hasPending: () => pending,
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending = false;
    },
    dispose() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
