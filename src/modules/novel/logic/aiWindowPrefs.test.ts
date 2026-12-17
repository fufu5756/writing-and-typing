import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AI_WINDOW_LAYOUT } from "../../../shared/components/AiChatWindow/layout";
import { setDatabaseForTests } from "../../../shared/db/client";
import { useFreshTestDatabase } from "../../../shared/db/testing";
import {
  DEFAULT_NOVEL_AI_WINDOW_PREFS,
  loadAiWindowPrefs,
  parseAiWindowPrefs,
  saveAiWindowPrefs,
} from "./aiWindowPrefs";

describe("parseAiWindowPrefs", () => {
  it("defaults to closed, 380×520, all novels, position attached", () => {
    expect(parseAiWindowPrefs(null)).toEqual({
      open: false,
      layout: DEFAULT_AI_WINDOW_LAYOUT,
      scope: "all",
      attachPosition: true,
    });
  });

  it("falls back field by field on corrupt data", () => {
    expect(parseAiWindowPrefs("{not json")).toEqual(DEFAULT_NOVEL_AI_WINDOW_PREFS);
    expect(parseAiWindowPrefs(JSON.stringify({ open: true, scope: "weird", layout: 3 }))).toEqual({
      ...DEFAULT_NOVEL_AI_WINDOW_PREFS,
      open: true,
    });
  });
});

describe("AI window prefs storage", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });
  afterEach(() => setDatabaseForTests(null));

  it("round-trips open state, layout and scope", async () => {
    expect(await loadAiWindowPrefs()).toEqual(DEFAULT_NOVEL_AI_WINDOW_PREFS);
    const prefs = {
      open: true,
      layout: { right: 100, bottom: 60, width: 450, height: 600 },
      scope: "current" as const,
      attachPosition: false,
    };
    await saveAiWindowPrefs(prefs);
    expect(await loadAiWindowPrefs()).toEqual(prefs);
  });
});
