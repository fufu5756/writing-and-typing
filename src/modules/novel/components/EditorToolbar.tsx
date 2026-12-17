import {
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  EDITOR_FONTS,
  EDITOR_THEMES,
  type EditorFontId,
  type EditorThemeId,
} from "../constants";
import { clampFontSize } from "../logic/editorPrefs";
import { useWorkbenchStore } from "../store/workbenchStore";

/** §5.4 编辑器外观：背景、字体、字号、首行缩进（只影响小说编辑器） */
export function EditorToolbar() {
  const prefs = useWorkbenchStore((s) => s.prefs);
  const updatePrefs = useWorkbenchStore((s) => s.updatePrefs);

  return (
    <div className="editor-toolbar" aria-label="编辑器外观">
      <div className="theme-swatches" role="radiogroup" aria-label="背景">
        {(Object.keys(EDITOR_THEMES) as EditorThemeId[]).map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={prefs.theme === id}
            className={`theme-swatch ${prefs.theme === id ? "active" : ""}`}
            style={{ background: EDITOR_THEMES[id].background }}
            title={EDITOR_THEMES[id].label}
            aria-label={EDITOR_THEMES[id].label}
            onClick={() => updatePrefs({ theme: id })}
          />
        ))}
      </div>
      <select
        aria-label="字体"
        value={prefs.font}
        onChange={(event) => updatePrefs({ font: event.target.value as EditorFontId })}
      >
        {(Object.keys(EDITOR_FONTS) as EditorFontId[]).map((id) => (
          <option key={id} value={id}>
            {EDITOR_FONTS[id].label}
          </option>
        ))}
      </select>
      <div className="font-size-control" aria-label="字号">
        <button
          type="button"
          className="icon-btn"
          disabled={prefs.fontSize <= EDITOR_FONT_SIZE_MIN}
          onClick={() => updatePrefs({ fontSize: clampFontSize(prefs.fontSize - 1) })}
          aria-label="减小字号"
        >
          A−
        </button>
        <span>{prefs.fontSize}px</span>
        <button
          type="button"
          className="icon-btn"
          disabled={prefs.fontSize >= EDITOR_FONT_SIZE_MAX}
          onClick={() => updatePrefs({ fontSize: clampFontSize(prefs.fontSize + 1) })}
          aria-label="增大字号"
        >
          A+
        </button>
      </div>
      <label className="checkbox-field indent-toggle">
        <input
          type="checkbox"
          checked={prefs.firstLineIndent}
          onChange={(event) => updatePrefs({ firstLineIndent: event.target.checked })}
        />
        首行缩进
      </label>
      <label
        className="checkbox-field indent-toggle"
        title="输入人物名、设定名的开头一两个字时提示补全"
      >
        <input
          type="checkbox"
          checked={prefs.nameCompletion}
          onChange={(event) => updatePrefs({ nameCompletion: event.target.checked })}
        />
        名字补全
      </label>
    </div>
  );
}
