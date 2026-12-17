import { describe, expect, it } from "vitest";
import { checkPreset, summarizePreset } from "./presetCheck";

const kinds = (raw: string) => checkPreset(raw).issues.map((issue) => issue.kind);

describe("preset check (§6.1.1, §16.4)", () => {
  it("cannot start with empty content", () => {
    const result = checkPreset("");
    expect(result.canStart).toBe(false);
    expect(kinds("")).toEqual(["empty"]);
  });

  it("passes plain English with digits and punctuation", () => {
    const result = checkPreset("Hello, world! 42 apples; (ok?) [x] {y} ~`@#$%^&*_+=|\\/<>");
    expect(result.canStart).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("converts Tab and full-width spaces to normal spaces and says so", () => {
    const result = checkPreset("a\tb\u3000c\u00a0d");
    expect(result.content).toBe("a b c d");
    expect(result.issues[0]).toMatchObject({
      kind: "special-whitespace",
      samples: ["Tab", "全角空格", "不换行空格"],
    });
    expect(result.issues[0]?.message).toContain("3 个");
  });

  it("warns about curly quotes and full-width punctuation but keeps them as different characters", () => {
    const result = checkPreset("It’s “fine”，ok…");
    expect(result.content).toBe("It’s “fine”，ok…");
    expect(result.canStart).toBe(true);
    const issue = result.issues.find((i) => i.kind === "confusable");
    expect(issue?.samples).toEqual(["’", "“", "”", "，", "…"]);
  });

  it("warns about Chinese and other non-English characters without blocking", () => {
    const result = checkPreset("hello 你好 café");
    expect(result.canStart).toBe(true);
    expect(result.issues.find((i) => i.kind === "non-english")?.samples).toEqual(["你", "好", "é"]);
  });

  it("keeps leading and trailing spaces or newlines but points them out", () => {
    const result = checkPreset("  hello\n");
    expect(result.content).toBe("  hello\n");
    const issue = result.issues.find((i) => i.kind === "edge-whitespace");
    expect(issue?.message).toContain("开头和结尾");
    expect(checkPreset("hello ").issues[0]?.message).toContain("结尾");
  });

  it("treats Windows line breaks as a single Enter", () => {
    expect(checkPreset("a\r\nb\rc").content).toBe("a\nb\nc");
  });

  it("lists each problem character only once", () => {
    const issue = checkPreset("’’’’").issues.find((i) => i.kind === "confusable");
    expect(issue?.samples).toEqual(["’"]);
  });
});

describe("summarizePreset", () => {
  it("flattens line breaks and truncates long text", () => {
    expect(summarizePreset("one\ntwo  three", 50)).toBe("one two three");
    expect(summarizePreset("abcdefghij", 4)).toBe("abcd…");
  });
});
