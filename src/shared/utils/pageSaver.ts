/**
 * 按条目（横线本的页、雅思作文）记下未保存内容的自动保存（计划书 §16.2.1）：停止输入约 1 秒保存；
 * 输入法组合中先不保存，组合结束后再计时；保存失败保留未保存的内容并稍后重试。
 * 删除、离开页面、关闭软件前调用 flush() 立即写入；切到另一条不影响已记下的未保存内容。
 * 保存按顺序一次一个，不会旧内容覆盖新内容。
 * 传了 recovery 时，未保存的内容同时记进异常退出恢复记录（§16.2.7），写进数据库后删除。
 */
import {
  discardUnsaved,
  flushUnsaved,
  markSaved,
  recordUnsaved,
  type RecoveryTarget,
} from "../recovery/recoveryJournal";

export type SaveStatus = "saved" | "pending" | "saving" | "error";

export interface PageSaverOptions {
  save: (pageId: string, content: string) => Promise<void>;
  delayMs: number;
  retryMs: number;
  onStatus?: (status: SaveStatus, error?: unknown) => void;
  recovery?: (pageId: string) => RecoveryTarget;
}

export interface PageSaver {
  update(pageId: string, content: string): void;
  setComposing(composing: boolean): void;
  /** 立即写入全部未保存内容；全部成功返回 true */
  flush(): Promise<boolean>;
  hasPending(): boolean;
  /** 关窗时保存失败：把未保存内容写进恢复记录；全部写好（下次启动能恢复）返回 true */
  prepareRecovery(): Promise<boolean>;
  /** 放弃全部未保存内容（连同恢复记录） */
  discard(): Promise<void>;
}

export function createPageSaver(options: PageSaverOptions): PageSaver {
  const pending = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let composing = false;
  let chain: Promise<boolean> = Promise.resolve(true);

  const report = (status: SaveStatus, error?: unknown) => options.onStatus?.(status, error);

  const clearTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const schedule = (delay: number) => {
    clearTimer();
    if (composing || pending.size === 0) return;
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, delay);
  };

  const writeAll = async (): Promise<boolean> => {
    if (pending.size === 0) return true;
    report("saving");
    for (const [pageId, content] of [...pending]) {
      try {
        await options.save(pageId, content);
      } catch (error) {
        report("error", error);
        schedule(options.retryMs);
        return false;
      }
      // 保存期间又改过的，留着下次再存
      if (pending.get(pageId) === content) pending.delete(pageId);
      if (options.recovery) void markSaved(options.recovery(pageId).key, content);
    }
    if (pending.size === 0) report("saved");
    else {
      report("pending");
      schedule(options.delayMs);
    }
    return true;
  };

  const run = (): Promise<boolean> => {
    chain = chain.then(writeAll, writeAll);
    return chain;
  };

  return {
    update(pageId, content) {
      pending.set(pageId, content);
      if (options.recovery) recordUnsaved(options.recovery(pageId), content);
      report("pending");
      schedule(options.delayMs);
    },
    setComposing(value) {
      composing = value;
      if (value) clearTimer();
      else schedule(options.delayMs);
    },
    async flush() {
      clearTimer();
      return run();
    },
    hasPending() {
      return pending.size > 0;
    },
    async prepareRecovery() {
      const { recovery } = options;
      if (!recovery) return false;
      return flushUnsaved([...pending.keys()].map((pageId) => recovery(pageId).key));
    },
    async discard() {
      clearTimer();
      const ids = [...pending.keys()];
      pending.clear();
      report("saved");
      if (options.recovery) {
        for (const pageId of ids) await discardUnsaved(options.recovery(pageId).key);
      }
    },
  };
}
