import { describe, expect, it } from "vitest";
import { checkRequestBudget } from "./requestBudget";

describe("checkRequestBudget", () => {
  it("passes small requests without confirmation", () => {
    expect(
      checkRequestBudget({ estimatedTokens: 5000, confirmThreshold: 100000, contextLimit: 64000 }),
    ).toEqual({ needsConfirm: false, message: "" });
  });

  it("asks to confirm above the cost threshold", () => {
    const check = checkRequestBudget({
      estimatedTokens: 120000,
      confirmThreshold: 100000,
      contextLimit: 1000000,
    });
    expect(check.needsConfirm).toBe(true);
    expect(check.message).toContain("费用");
    expect(check.message).not.toContain("上下文上限");
  });

  it("warns when the context limit would be exceeded", () => {
    const check = checkRequestBudget({
      estimatedTokens: 70000,
      confirmThreshold: 100000,
      contextLimit: 64000,
    });
    expect(check.needsConfirm).toBe(true);
    expect(check.message).toContain("先压缩记忆");
  });

  it("a threshold of 0 disables the cost prompt", () => {
    expect(
      checkRequestBudget({ estimatedTokens: 500000, confirmThreshold: 0, contextLimit: 0 })
        .needsConfirm,
    ).toBe(false);
  });
});
