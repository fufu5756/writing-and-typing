import { describe, expect, it } from "vitest";
import {
  applyTypingKey,
  createTypingSession,
  elapsedMs,
  hasProgress,
  shouldCountBackspace,
  shouldFinish,
  typedCharFor,
  type TypingKeyInput,
  type TypingSession,
} from "./typingSession";

function key(value: string, overrides: Partial<TypingKeyInput> = {}): TypingKeyInput {
  return {
    key: value,
    repeat: false,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...overrides,
  };
}

function press(session: TypingSession, keys: Array<string | TypingKeyInput>, startAt = 1_000) {
  let current = session;
  keys.forEach((k, index) => {
    current = applyTypingKey(
      current,
      typeof k === "string" ? key(k) : k,
      startAt + index * 100,
    ).session;
  });
  return current;
}

describe("Backspace counting (§6.1.4)", () => {
  it("counts one per press and ignores key repeat from holding it down", () => {
    expect(shouldCountBackspace(key("Backspace"))).toBe(true);
    expect(shouldCountBackspace(key("Backspace", { repeat: true }))).toBe(false);
  });

  it("does not count during IME composition", () => {
    expect(shouldCountBackspace(key("Backspace", { isComposing: true }))).toBe(false);
  });

  it("a long press deletes several characters but counts once", () => {
    const session = press(createTypingSession("abcdef"), [
      "a",
      "b",
      "c",
      "Backspace",
      key("Backspace", { repeat: true }),
      key("Backspace", { repeat: true }),
    ]);
    expect(session.typed).toBe("");
    expect(session.backspaceCount).toBe(1);
  });

  it("counts Backspace before the first character without starting the timer (§16.4)", () => {
    const session = press(createTypingSession("abc"), ["Backspace", "Backspace"]);
    expect(session.backspaceCount).toBe(2);
    expect(session.startedAt).toBeNull();
    expect(hasProgress(session)).toBe(true);
  });
});

describe("timing (§6.1.3)", () => {
  it("starts at the first typed character, not when the page opens", () => {
    let session = createTypingSession("abc");
    session = applyTypingKey(session, key("Shift"), 500).session;
    expect(session.startedAt).toBeNull();
    session = applyTypingKey(session, key("a"), 2_000).session;
    expect(session.startedAt).toBe(2_000);
    expect(elapsedMs(session, 2_750)).toBe(750);
  });

  it("freezes the elapsed time at the moment of the last character", () => {
    const session = press(createTypingSession("ab"), ["a", "b"], 1_000);
    expect(session.finishedAt).toBe(1_100);
    expect(elapsedMs(session, 9_999)).toBe(100);
  });
});

describe("auto finish (§6.1.5)", () => {
  it("ends when the input reaches the preset length, even if the last character is wrong", () => {
    expect(shouldFinish("abc", "ab")).toBe(false);
    expect(shouldFinish("abc", "abx")).toBe(true);
    const session = press(createTypingSession("abc"), ["a", "b", "x"]);
    expect(session.finishedAt).not.toBeNull();
    expect(session.typed).toBe("abx");
  });

  it("accepts no more input after finishing", () => {
    const finished = press(createTypingSession("ab"), ["a", "b"]);
    const after = applyTypingKey(finished, key("c"), 5_000);
    expect(after.outcome).toBe("finished");
    expect(applyTypingKey(finished, key("Backspace"), 5_000).session.typed).toBe("ab");
  });

  it("a single-character test finishes at once with zero duration", () => {
    const session = press(createTypingSession("a"), ["a"]);
    expect(session.finishedAt).toBe(session.startedAt);
    expect(elapsedMs(session, 99_999)).toBe(0);
  });
});

describe("input rules (§6.1.7)", () => {
  it("only appends; arrows, Delete, Home and Tab change nothing", () => {
    let session = press(createTypingSession("abcdef"), ["a", "b"]);
    for (const name of ["ArrowLeft", "Delete", "Home", "Tab"]) {
      const result = applyTypingKey(session, key(name), 3_000);
      expect(result.outcome).toBe("blocked");
      session = result.session;
    }
    expect(session.typed).toBe("ab");
  });

  it("Enter types a newline that counts as one character", () => {
    const session = press(createTypingSession("a\nb"), ["a", "Enter", "b"]);
    expect(session.typed).toBe("a\nb");
    expect(session.finishedAt).not.toBeNull();
  });

  it("ignores Ctrl/Cmd shortcuts such as paste, but accepts AltGr characters", () => {
    expect(typedCharFor(key("v", { ctrlKey: true }))).toBeNull();
    expect(typedCharFor(key("v", { metaKey: true }))).toBeNull();
    expect(typedCharFor(key("@", { ctrlKey: true, altKey: true }))).toBe("@");
    const result = applyTypingKey(createTypingSession("abc"), key("v", { ctrlKey: true }), 0);
    expect(result.outcome).toBe("shortcut");
    expect(result.session.typed).toBe("");
  });

  it("ignores IME composition keys entirely", () => {
    const session = createTypingSession("abc");
    expect(applyTypingKey(session, key("Process"), 0).outcome).toBe("ime");
    expect(applyTypingKey(session, key("n", { isComposing: true }), 0).outcome).toBe("ime");
    expect(
      applyTypingKey(session, key("n", { isComposing: true }), 0).session.startedAt,
    ).toBeNull();
  });

  it("Backspace removes only the last character", () => {
    const session = press(createTypingSession("abcdef"), ["a", "x", "c", "Backspace"]);
    expect(session.typed).toBe("ax");
  });
});

describe("error log (recorded for §6.1.9)", () => {
  it("records each wrong character with position, expected, typed and time offset", () => {
    // 按键时刻：1000、1100、1200……；第一个字符在 1000 时开始计时
    const session = press(createTypingSession("cat"), ["c", "x", "t"]);
    expect(session.errors).toEqual([{ position: 1, expected: "a", typed: "x", offsetMs: 100 }]);
  });

  it("keeps mistakes that were later deleted with Backspace and retyped", () => {
    const session = press(createTypingSession("cat"), [
      "c",
      "s",
      "Backspace",
      "d",
      "Backspace",
      "a",
    ]);
    expect(session.typed).toBe("ca");
    expect(session.errors).toEqual([
      { position: 1, expected: "a", typed: "s", offsetMs: 100 },
      { position: 1, expected: "a", typed: "d", offsetMs: 300 },
    ]);
  });

  it("a wrong first character has offset 0; Enter and newlines are recorded as typed", () => {
    const session = press(createTypingSession("a\nb"), [
      "s",
      "Backspace",
      "a",
      " ",
      "Backspace",
      "Enter",
    ]);
    expect(session.errors).toEqual([
      { position: 0, expected: "a", typed: "s", offsetMs: 0 },
      { position: 1, expected: "\n", typed: " ", offsetMs: 300 },
    ]);
  });

  it("records a wrong last character even though it ends the test", () => {
    const session = press(createTypingSession("ab"), ["a", "c"]);
    expect(session.finishedAt).not.toBeNull();
    expect(session.errors).toEqual([{ position: 1, expected: "b", typed: "c", offsetMs: 100 }]);
  });

  it("correct typing, blocked keys and IME keys record nothing", () => {
    const session = press(createTypingSession("ab"), [
      key("q", { isComposing: true }),
      "ArrowLeft",
      key("v", { ctrlKey: true }),
      "a",
      "b",
    ]);
    expect(session.errors).toEqual([]);
  });
});
