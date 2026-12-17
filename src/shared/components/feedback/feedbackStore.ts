import { create } from "zustand";

/**
 * 应用内确认框 / 输入框 / 轻提示。替代 window.confirm / prompt（桌面 WebView 中样式不可控，且会阻塞线程）。
 */

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** 只有一个「确定」按钮的提示框 */
  hideCancel?: boolean;
}

export interface PromptOptions {
  title: string;
  message?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
}

type DialogRequest =
  | { kind: "confirm"; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { kind: "prompt"; options: PromptOptions; resolve: (value: string | null) => void };

export type ToastKind = "info" | "success" | "error";

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

interface FeedbackState {
  dialog: DialogRequest | null;
  toasts: Toast[];
  closeDialog: (result: boolean | string | null) => void;
  dismissToast: (id: number) => void;
}

const TOAST_DURATION_MS = { info: 3_000, success: 3_000, error: 6_000 } as const;
let nextToastId = 1;

export const useFeedbackStore = create<FeedbackState>((set, get) => ({
  dialog: null,
  toasts: [],
  closeDialog(result) {
    const dialog = get().dialog;
    if (!dialog) return;
    set({ dialog: null });
    if (dialog.kind === "confirm") dialog.resolve(result === true);
    else dialog.resolve(typeof result === "string" ? result : null);
  },
  dismissToast(id) {
    set({ toasts: get().toasts.filter((toast) => toast.id !== id) });
  },
}));

function openDialog(request: DialogRequest): void {
  const previous = useFeedbackStore.getState().dialog;
  // 同一时间只显示一个对话框；被顶掉的视为取消
  if (previous) {
    if (previous.kind === "confirm") previous.resolve(false);
    else previous.resolve(null);
  }
  useFeedbackStore.setState({ dialog: request });
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => openDialog({ kind: "confirm", options, resolve }));
}

export function promptDialog(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => openDialog({ kind: "prompt", options, resolve }));
}

export function showToast(message: string, kind: ToastKind = "info"): void {
  const id = nextToastId++;
  useFeedbackStore.setState((state) => ({ toasts: [...state.toasts, { id, kind, message }] }));
  setTimeout(() => useFeedbackStore.getState().dismissToast(id), TOAST_DURATION_MS[kind]);
}

/** SQLite 的常见英文报错配上中文说明，原文留在括号里方便排查 */
const KNOWN_ERRORS: Array<[RegExp, string]> = [
  [/database is locked|database table is locked/i, "数据库正被其他程序占用"],
  [/database or disk is full|no space left/i, "磁盘空间不足"],
  [/readonly database|read-only file system/i, "数据文件是只读的，无法写入"],
  [/disk I\/O error/i, "读写磁盘出错"],
];

export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(raw));
  if (!known) return raw;
  const [, label = "", detail = raw] = /^([^：]{1,20}：)?([\s\S]*)$/.exec(raw) ?? [];
  return `${label}${known[1]}（${detail}）`;
}
