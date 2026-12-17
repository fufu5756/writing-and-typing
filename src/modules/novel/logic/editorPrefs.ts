import {
  EDITOR_FONT_SIZE_DEFAULT,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  EDITOR_FONTS,
  EDITOR_THEMES,
  type EditorFontId,
  type EditorThemeId,
} from "../constants";
import { readEditorPrefsRaw, writeEditorPrefsRaw } from "../data/editorPrefsRepository";

export interface EditorPrefs {
  theme: EditorThemeId;
  font: EditorFontId;
  fontSize: number;
  firstLineIndent: boolean;
  /** 人名、地名自动补全（§5.4），默认开启 */
  nameCompletion: boolean;
}

export const DEFAULT_EDITOR_PREFS: EditorPrefs = {
  theme: "eye-care",
  font: "system",
  fontSize: EDITOR_FONT_SIZE_DEFAULT,
  firstLineIndent: true,
  nameCompletion: true,
};

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return EDITOR_FONT_SIZE_DEFAULT;
  return Math.min(EDITOR_FONT_SIZE_MAX, Math.max(EDITOR_FONT_SIZE_MIN, Math.round(size)));
}

/** 只接受已知取值，坏数据逐项回退默认，不会让编辑器打不开 */
export function parseEditorPrefs(raw: string | null): EditorPrefs {
  if (!raw) return { ...DEFAULT_EDITOR_PREFS };
  let parsed: Partial<Record<keyof EditorPrefs, unknown>>;
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return { ...DEFAULT_EDITOR_PREFS };
  }
  return {
    theme:
      typeof parsed.theme === "string" && parsed.theme in EDITOR_THEMES
        ? (parsed.theme as EditorThemeId)
        : DEFAULT_EDITOR_PREFS.theme,
    font:
      typeof parsed.font === "string" && parsed.font in EDITOR_FONTS
        ? (parsed.font as EditorFontId)
        : DEFAULT_EDITOR_PREFS.font,
    fontSize:
      typeof parsed.fontSize === "number"
        ? clampFontSize(parsed.fontSize)
        : DEFAULT_EDITOR_PREFS.fontSize,
    firstLineIndent:
      typeof parsed.firstLineIndent === "boolean"
        ? parsed.firstLineIndent
        : DEFAULT_EDITOR_PREFS.firstLineIndent,
    nameCompletion:
      typeof parsed.nameCompletion === "boolean"
        ? parsed.nameCompletion
        : DEFAULT_EDITOR_PREFS.nameCompletion,
  };
}

export async function loadEditorPrefs(): Promise<EditorPrefs> {
  return parseEditorPrefs(await readEditorPrefsRaw());
}

export async function saveEditorPrefs(prefs: EditorPrefs): Promise<void> {
  await writeEditorPrefsRaw(JSON.stringify(prefs));
}
