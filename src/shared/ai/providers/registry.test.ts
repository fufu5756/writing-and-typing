import { describe, expect, it } from "vitest";
import { getProviderAdapter, listProviderAdapters } from "./index";

describe("AI provider registry", () => {
  it("registers three default providers", () => {
    const ids = listProviderAdapters()
      .map((a) => a.id)
      .sort();
    expect(ids).toEqual(["deepseek", "gemini", "grok"]);
  });

  it("returns adapter by id", () => {
    expect(getProviderAdapter("deepseek").displayName).toContain("DeepSeek");
    expect(getProviderAdapter("grok").displayName).toContain("Grok");
    expect(getProviderAdapter("gemini").displayName).toContain("Gemini");
  });
});
