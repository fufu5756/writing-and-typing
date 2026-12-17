import { describe, expect, it } from "vitest";
import { estimateTokens, estimateMessagesTokens } from "./tokenEstimate";

describe("tokenEstimate", () => {
  it("estimates chinese text", () => {
    expect(estimateTokens("你好世界")).toBeGreaterThan(0);
  });

  it("estimates english text lower density", () => {
    const en = estimateTokens("abcd");
    const zh = estimateTokens("你好");
    expect(zh).toBeGreaterThanOrEqual(en);
  });

  it("sums message tokens", () => {
    expect(estimateMessagesTokens([{ content: "a" }, { content: "b" }])).toBe(
      estimateTokens("a") + estimateTokens("b"),
    );
  });
});
