import { describe, expect, it } from "vitest";
import { normalizePreset, presetNeedsNormalize } from "./normalizePreset";

describe("normalizePreset", () => {
  it("turns curly quotes, dashes, ellipsis and full-width punctuation into ASCII", () => {
    expect(normalizePreset("It’s “fine”—ok…")).toBe('It\'s "fine"-ok...');
    expect(normalizePreset("Ｈｅｌｌｏ， world！")).toBe("Hello, world!");
    expect(normalizePreset("wait–then")).toBe("wait-then");
  });

  it("turns tabs, full-width spaces and extra blank lines into ordinary spaces and newlines", () => {
    expect(normalizePreset("a\tb\u3000c\u00a0d")).toBe("a b c d");
    expect(normalizePreset("one\n\n\n\ntwo  \n")).toBe("one\n\ntwo\n");
    expect(normalizePreset("a\r\nb")).toBe("a\nb");
  });

  it("leaves already plain English unchanged", () => {
    const plain = "The quick brown fox jumps over the lazy dog.";
    expect(normalizePreset(plain)).toBe(plain);
    expect(presetNeedsNormalize(plain)).toBe(false);
    expect(presetNeedsNormalize("It’s")).toBe(true);
  });
});
