import { describe, expect, it } from "vitest";
import { REFERENCE_COLLAPSE_MAX_WIDTH, shouldCollapseSidePanels } from "./referenceLayout";

describe("reference layout", () => {
  it("collapses side panels at a 1366-wide window and leaves a wide window alone", () => {
    expect(shouldCollapseSidePanels(1366)).toBe(true);
    expect(shouldCollapseSidePanels(REFERENCE_COLLAPSE_MAX_WIDTH)).toBe(true);
    expect(shouldCollapseSidePanels(REFERENCE_COLLAPSE_MAX_WIDTH + 1)).toBe(false);
  });
});
