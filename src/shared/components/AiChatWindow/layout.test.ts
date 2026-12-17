import { describe, expect, it } from "vitest";
import {
  clampLayout,
  DEFAULT_AI_WINDOW_LAYOUT,
  movedLayout,
  parseLayout,
  resizedLayout,
} from "./layout";

const viewport = { width: 1280, height: 800 };

describe("AI window layout", () => {
  it("defaults to 380×520", () => {
    expect(DEFAULT_AI_WINDOW_LAYOUT).toMatchObject({ width: 380, height: 520 });
  });

  it("moves with the mouse (anchored bottom-right)", () => {
    const moved = movedLayout(DEFAULT_AI_WINDOW_LAYOUT, -100, -50);
    expect(moved.right).toBe(DEFAULT_AI_WINDOW_LAYOUT.right + 100);
    expect(moved.bottom).toBe(DEFAULT_AI_WINDOW_LAYOUT.bottom + 50);
  });

  it("grows when the top-left grip is dragged up-left", () => {
    const resized = resizedLayout(DEFAULT_AI_WINDOW_LAYOUT, -40, -30);
    expect(resized).toMatchObject({ width: 420, height: 550 });
  });

  it("keeps the window inside the viewport and above the minimum size", () => {
    expect(clampLayout({ right: -50, bottom: 5000, width: 100, height: 100 }, viewport)).toEqual({
      right: 8,
      bottom: 800 - 360 - 8,
      width: 300,
      height: 360,
    });
    const big = clampLayout({ right: 0, bottom: 0, width: 5000, height: 5000 }, viewport);
    expect(big).toMatchObject({ width: 1264, height: 784, right: 8, bottom: 8 });
  });

  it("parses saved layouts field by field", () => {
    expect(parseLayout({ right: 40, width: "x", height: Number.NaN })).toEqual({
      ...DEFAULT_AI_WINDOW_LAYOUT,
      right: 40,
    });
    expect(parseLayout(null)).toEqual(DEFAULT_AI_WINDOW_LAYOUT);
  });
});
