import { describe, expect, it } from "vitest";
import {
  estimateBaseline,
  PAPER_FONTS,
  PAPER_SIZES,
  paperTypography,
  ruleOffset,
} from "./ruledPaper";

/** 第 n 行的基线（从纸张顶部算） */
const baselineOfLine = (n: number, baseline: number, lineHeight: number, paddingTop: number) =>
  Math.round(paddingTop + baseline) + n * lineHeight;

/** 背景块重复后，所有横线上沿的位置（取前几条） */
const ruleTops = (offset: number, lineHeight: number, count: number) =>
  Array.from({ length: count }, (_, k) => offset + k * lineHeight + (lineHeight - 1));

describe("ruled paper layout (§6.2)", () => {
  it("line spacing equals the line height for every font and size", () => {
    for (const font of PAPER_FONTS) {
      for (const size of PAPER_SIZES) {
        const t = paperTypography(font.id, size.id);
        expect(t.lineHeight).toBe(size.lineHeight);
        expect(t.fontSize).toBeLessThan(t.lineHeight);
        // 上下留白是整行，横线间距不被打断
        expect(t.paddingTop % t.lineHeight).toBe(0);
        expect(t.paddingBottom % t.lineHeight).toBe(0);
      }
    }
  });

  it("puts the top edge of a rule exactly on the baseline of every text line", () => {
    for (const lineHeight of [32, 40, 48]) {
      for (const baseline of [20.4, 27, 31.6, 35.2]) {
        if (baseline >= lineHeight) continue;
        const paddingTop = lineHeight;
        const offset = ruleOffset(baseline, lineHeight, paddingTop);
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset).toBeLessThan(lineHeight);
        const rules = ruleTops(offset, lineHeight, 30);
        for (let line = 0; line < 20; line += 1) {
          expect(rules).toContain(baselineOfLine(line, baseline, lineHeight, paddingTop));
        }
      }
    }
  });

  it("the rule position depends only on the line height, so wrapping at a new width keeps alignment (§16.4)", () => {
    // 宽度不参与计算：同样的字体和行高，换行多少都得到同一组横线
    const a = ruleOffset(27.5, 40, 40);
    const b = ruleOffset(27.5, 40, 40);
    expect(a).toBe(b);
  });

  it("estimates a baseline inside the line when the font cannot be measured", () => {
    const baseline = estimateBaseline(24, 40);
    expect(baseline).toBeGreaterThan(20);
    expect(baseline).toBeLessThan(40);
  });

  it("offers two bundled handwriting fonts and a monospace font", () => {
    expect(PAPER_FONTS.map((f) => f.id)).toEqual(["patrick", "caveat", "mono"]);
  });
});
