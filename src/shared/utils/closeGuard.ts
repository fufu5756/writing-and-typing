import { create } from "zustand";
import { isTauriRuntime } from "./isTauri";

/**
 * 关闭软件前的统一处理。Tauri 的每个 onCloseRequested 监听在自己的处理函数结束后就会销毁窗口，
 * 多处各自监听会互相抢先，所以全软件只注册一个监听，按 order 从小到大依次执行各模块的钩子。
 *
 * 钩子返回 true 表示可以继续；返回 CloseProblem 表示有内容没能保存，后面的钩子不再执行，
 * 窗口不关，弹出关窗提示：重试保存、先关闭（下次打开时恢复）、或放弃未保存内容并关闭。
 * 选了后两项后再按 force 模式跑一遍全部钩子：保存类钩子直接放行，其余钩子（如停止 AI 请求）照常执行。
 */
export interface CloseProblem {
  /** 哪里没保存，例如「小说正文」「雅思作文」 */
  label: string;
  reason: string;
  /** 未保存的内容都已写进恢复记录：可以先关闭，下次打开软件时自动恢复 */
  recoverable: boolean;
  /** 放弃未保存内容：清掉恢复记录，不再尝试保存 */
  discard: () => Promise<void>;
}

export interface CloseContext {
  /** 用户已在关窗提示里选择先关闭或放弃：保存类钩子不要再拦 */
  force: boolean;
}

export type BeforeCloseHook = (context: CloseContext) => Promise<true | CloseProblem>;

interface RegisteredHook {
  order: number;
  run: BeforeCloseHook;
}

const hooks = new Set<RegisteredHook>();

export function registerBeforeClose(run: BeforeCloseHook, order = 0): () => void {
  const entry: RegisteredHook = { order, run };
  hooks.add(entry);
  return () => {
    hooks.delete(entry);
  };
}

/** 依次执行钩子；返回没能保存的问题（空数组表示可以关窗） */
export async function runBeforeCloseHooks(
  context: CloseContext = { force: false },
): Promise<CloseProblem[]> {
  const ordered = [...hooks].sort((a, b) => a.order - b.order);
  for (const hook of ordered) {
    try {
      const result = await hook.run(context);
      if (result !== true && !context.force) return [result];
    } catch (error) {
      console.warn("[close] 关闭前处理失败", error);
    }
  }
  return [];
}

interface CloseDialogState {
  problems: CloseProblem[] | null;
}

/** 关窗提示的状态；由 CloseProblemDialog 显示 */
export const useCloseDialogStore = create<CloseDialogState>(() => ({ problems: null }));

export function createCloseRequestedHandler(
  run: (context?: CloseContext) => Promise<CloseProblem[]> = runBeforeCloseHooks,
  onBlocked: (problems: CloseProblem[]) => void = (problems) =>
    useCloseDialogStore.setState({ problems }),
) {
  return async (event: { preventDefault: () => void }) => {
    const problems = await run();
    if (problems.length > 0) {
      event.preventDefault();
      onBlocked(problems);
    }
  };
}

async function destroyWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().destroy();
}

/** 关窗提示里的「重试保存」：成功就关窗，仍失败则更新提示 */
export async function retryCloseAfterProblem(): Promise<boolean> {
  const problems = await runBeforeCloseHooks();
  if (problems.length > 0) {
    useCloseDialogStore.setState({ problems });
    return false;
  }
  useCloseDialogStore.setState({ problems: null });
  await destroyWindow();
  return true;
}

/** 关窗提示里的「关闭，下次打开时恢复」或「放弃未保存内容并关闭」 */
export async function forceCloseAfterProblem(discard: boolean): Promise<void> {
  const problems = useCloseDialogStore.getState().problems ?? [];
  if (discard) {
    for (const problem of problems) {
      await problem.discard().catch((error: unknown) => console.warn("[close] 放弃失败", error));
    }
  }
  await runBeforeCloseHooks({ force: true });
  useCloseDialogStore.setState({ problems: null });
  await destroyWindow();
}

export function dismissCloseProblem(): void {
  useCloseDialogStore.setState({ problems: null });
}

/** 在应用根部调用一次；返回解除函数 */
export function installCloseCoordinator(): () => void {
  if (!isTauriRuntime()) return () => undefined;
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
    const stop = await getCurrentWindow().onCloseRequested(createCloseRequestedHandler());
    if (cancelled) stop();
    else unlisten = stop;
  });
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

export function resetCloseHooksForTests(): void {
  hooks.clear();
  useCloseDialogStore.setState({ problems: null });
}
