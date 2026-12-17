import { DEFAULT_ESSAY_FONT_SIZE, ESSAY_FONT_SIZES } from "../constants";
import {
  IELTS_EDITOR_PREFS_KEY,
  readIeltsSetting,
  writeIeltsSetting,
} from "../data/ieltsSettingsRepository";

export interface EssayEditorPrefs {
  fontSize: number;
}

export const DEFAULT_ESSAY_EDITOR_PREFS: EssayEditorPrefs = { fontSize: DEFAULT_ESSAY_FONT_SIZE };

export function parseEditorPrefs(raw: string | null): EssayEditorPrefs {
  if (!raw) return { ...DEFAULT_ESSAY_EDITOR_PREFS };
  try {
    const parsed = JSON.parse(raw) as { fontSize?: unknown };
    const size = Number(parsed.fontSize);
    return {
      fontSize: (ESSAY_FONT_SIZES as readonly number[]).includes(size)
        ? size
        : DEFAULT_ESSAY_FONT_SIZE,
    };
  } catch {
    return { ...DEFAULT_ESSAY_EDITOR_PREFS };
  }
}

export async function loadEditorPrefs(): Promise<EssayEditorPrefs> {
  return parseEditorPrefs(await readIeltsSetting(IELTS_EDITOR_PREFS_KEY));
}

export async function saveEditorPrefs(prefs: EssayEditorPrefs): Promise<void> {
  await writeIeltsSetting(IELTS_EDITOR_PREFS_KEY, JSON.stringify(prefs));
}
