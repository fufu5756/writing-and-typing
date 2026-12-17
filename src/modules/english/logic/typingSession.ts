/**
 * 打字测试的输入状态（计划书 §6.1.3–§6.1.5、§6.1.7、§16.4）。纯函数，不依赖界面，时间由调用方传入。
 */

import type { TypingErrorEvent } from "../types";

export interface TypingSession {
  target: string;
  typed: string;
  /** 敲下第一个字符的时刻；之前为 null（计时未开始） */
  startedAt: number | null;
  /** 输入到最后一个字符的时刻；之后不再接受输入 */
  finishedAt: number | null;
  backspaceCount: number;
  /** 每次打错都追加一条，之后删掉重打也不移除（§6.1.9 的错键统计需要） */
  errors: TypingErrorEvent[];
}

/** 从 KeyboardEvent 里取出的、与判断有关的字段 */
export interface TypingKeyInput {
  key: string;
  repeat: boolean;
  isComposing: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export type KeyOutcome =
  /** 已处理（追加、删除或计数） */
  | "handled"
  /** 与输入无关的键（方向键、Delete、Home 等）：吞掉，不能移动光标或修改中间内容 */
  | "blocked"
  /** 组合键（Ctrl+C、Ctrl+V 等）：不当作输入 */
  | "shortcut"
  /** 输入法正在组合或系统送来的 Process 键：不计数、不输入 */
  | "ime"
  /** 已结束：不再接受输入 */
  | "finished";

export function createTypingSession(target: string): TypingSession {
  return {
    target,
    typed: "",
    startedAt: null,
    finishedAt: null,
    backspaceCount: 0,
    errors: [],
  };
}

export function isSessionStarted(session: TypingSession): boolean {
  return session.startedAt !== null;
}

export function isSessionFinished(session: TypingSession): boolean {
  return session.finishedAt !== null;
}

/** 有需要放弃确认的进度：已开始计时，或已按过 Backspace */
export function hasProgress(session: TypingSession): boolean {
  return isSessionStarted(session) || session.backspaceCount > 0;
}

/**
 * §6.1.4：每次按下 Backspace 计 1 次；长按的系统重复（repeat）不计；输入法组合期间不计。
 * Ctrl/Alt + Backspace 也只算一次按下。
 */
export function shouldCountBackspace(input: TypingKeyInput): boolean {
  return input.key === "Backspace" && !input.repeat && !input.isComposing;
}

/** §6.1.5：输入长度达到预设长度即结束，最后一个字符打错也结束 */
export function shouldFinish(target: string, typed: string): boolean {
  return target.length > 0 && typed.length >= target.length;
}

/**
 * 把按键换成要追加的字符；不是可输入字符时返回 null。
 * Windows 上 AltGr 会同时带 Ctrl 和 Alt，这种情况仍按字符处理。
 */
export function typedCharFor(input: TypingKeyInput): string | null {
  if (input.key === "Enter") return "\n";
  if (input.key.length !== 1) return null;
  const altGr = input.ctrlKey && input.altKey;
  if ((input.ctrlKey || input.metaKey) && !altGr) return null;
  return input.key;
}

function appendChar(session: TypingSession, char: string, now: number): TypingSession {
  const position = session.typed.length;
  const typed = session.typed + char;
  const startedAt = session.startedAt ?? now;
  const finishedAt = shouldFinish(session.target, typed) ? now : null;
  const expected = session.target[position] ?? "";
  const errors =
    char === expected
      ? session.errors
      : [...session.errors, { position, expected, typed: char, offsetMs: now - startedAt }];
  return { ...session, typed, startedAt, finishedAt, errors };
}

/**
 * 处理一次按键，返回新的状态和处理结果。
 * - 计时从第一个字符开始（§6.1.3）；第一个字符之前按 Backspace 只计数，不开始计时（§16.4）。
 * - 只能在末尾追加，Backspace 只删最后一个字符（§6.1.7）；长按 Backspace 仍逐个删除，但只计 1 次。
 */
export function applyTypingKey(
  session: TypingSession,
  input: TypingKeyInput,
  now: number,
): { session: TypingSession; outcome: KeyOutcome } {
  if (isSessionFinished(session)) return { session, outcome: "finished" };
  if (input.isComposing || input.key === "Process") return { session, outcome: "ime" };

  if (input.key === "Backspace") {
    const backspaceCount = session.backspaceCount + (shouldCountBackspace(input) ? 1 : 0);
    return {
      session: { ...session, typed: session.typed.slice(0, -1), backspaceCount },
      outcome: "handled",
    };
  }

  const char = typedCharFor(input);
  if (char !== null) return { session: appendChar(session, char, now), outcome: "handled" };
  if (input.key.length === 1) return { session, outcome: "shortcut" };
  return { session, outcome: "blocked" };
}

/** 已用时间：未开始为 0；结束后固定为结束时刻 */
export function elapsedMs(session: TypingSession, now: number): number {
  if (session.startedAt === null) return 0;
  return (session.finishedAt ?? now) - session.startedAt;
}
