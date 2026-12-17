import {
  DEFAULT_AI_WINDOW_LAYOUT,
  parseLayout,
  type AiWindowLayout,
} from "../../../shared/components/AiChatWindow/layout";
import { DEFAULT_NOVEL_AI_SCOPE, type NovelAiScope } from "../constants";
import { readAiWindowPrefsRaw, writeAiWindowPrefsRaw } from "../data/aiWindowPrefsRepository";

export interface NovelAiWindowPrefs {
  open: boolean;
  layout: AiWindowLayout;
  scope: NovelAiScope;
  /** §5.5.2a「附带当前位置」，默认开启 */
  attachPosition: boolean;
}

export const DEFAULT_NOVEL_AI_WINDOW_PREFS: NovelAiWindowPrefs = {
  open: false,
  layout: DEFAULT_AI_WINDOW_LAYOUT,
  scope: DEFAULT_NOVEL_AI_SCOPE,
  attachPosition: true,
};

/** 坏数据逐项回退默认，不会让小窗口打不开 */
export function parseAiWindowPrefs(raw: string | null): NovelAiWindowPrefs {
  if (!raw) return { ...DEFAULT_NOVEL_AI_WINDOW_PREFS };
  let parsed: Partial<Record<keyof NovelAiWindowPrefs, unknown>>;
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return { ...DEFAULT_NOVEL_AI_WINDOW_PREFS };
  }
  return {
    open: typeof parsed.open === "boolean" ? parsed.open : DEFAULT_NOVEL_AI_WINDOW_PREFS.open,
    layout: parseLayout(parsed.layout),
    scope:
      parsed.scope === "all" || parsed.scope === "current"
        ? parsed.scope
        : DEFAULT_NOVEL_AI_WINDOW_PREFS.scope,
    attachPosition:
      typeof parsed.attachPosition === "boolean"
        ? parsed.attachPosition
        : DEFAULT_NOVEL_AI_WINDOW_PREFS.attachPosition,
  };
}

export async function loadAiWindowPrefs(): Promise<NovelAiWindowPrefs> {
  return parseAiWindowPrefs(await readAiWindowPrefsRaw());
}

export async function saveAiWindowPrefs(prefs: NovelAiWindowPrefs): Promise<void> {
  await writeAiWindowPrefsRaw(JSON.stringify(prefs));
}
