import { describe, expect, it } from "vitest";
import { isColorMode, resolveColorMode } from "./colorMode";

describe("color mode", () => {
  it("accepts only the three saved choices", () => {
    expect(isColorMode("light")).toBe(true);
    expect(isColorMode("dark")).toBe(true);
    expect(isColorMode("system")).toBe(true);
    expect(isColorMode("night")).toBe(false);
    expect(isColorMode(undefined)).toBe(false);
  });

  it("follows the system only when the choice is system", () => {
    expect(resolveColorMode("light", true)).toBe("light");
    expect(resolveColorMode("dark", false)).toBe("dark");
    expect(resolveColorMode("system", true)).toBe("dark");
    expect(resolveColorMode("system", false)).toBe("light");
  });
});
