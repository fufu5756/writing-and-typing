// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IeltsScoreRecord } from "../types";
import { BandTrendChart } from "./BandTrendChart";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function record(id: string, overall: number, essayDeleted = false): IeltsScoreRecord {
  return {
    id,
    essayId: "e1",
    essayLabel: "Task 2 · topic",
    essayDeleted,
    taskType: "task2",
    overall,
    taskResponse: overall,
    coherenceCohesion: overall,
    lexicalResource: overall,
    grammaticalRange: overall,
    messageId: `m-${id}`,
    isRewrite: false,
    createdAt: "2026-12-11T05:00:00.000Z",
  };
}

describe("BandTrendChart", () => {
  it("draws the target band as a labelled dashed line, and points clear of the y axis", () => {
    act(() =>
      root.render(
        <BandTrendChart
          title="Task 2"
          records={[record("a", 5.5), record("b", 6)]}
          targetBand={7}
        />,
      ),
    );
    expect(container.querySelector(".ielts-trend-target")).not.toBeNull();
    expect(container.querySelector(".ielts-trend-target-label")?.textContent).toBe("目标 7.0");
    const axisX = Number(container.querySelector(".ielts-trend-grid")!.getAttribute("x1"));
    const firstX = Number(container.querySelector(".ielts-trend-dot")!.getAttribute("cx"));
    expect(firstX - axisX).toBeGreaterThanOrEqual(20);
  });

  it("has no target line when no target band is set, and marks points of deleted essays", () => {
    act(() => root.render(<BandTrendChart title="Task 1" records={[record("a", 6.5, true)]} />));
    expect(container.querySelector(".ielts-trend-target")).toBeNull();
    expect(container.querySelector(".ielts-trend-dot-deleted")).not.toBeNull();
  });
});
