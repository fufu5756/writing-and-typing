import { useState } from "react";
import { Button } from "../../../shared/components/Button";
import { PRESET_SUMMARY_LENGTH } from "../constants";
import { summarizePreset } from "../logic/presetCheck";
import type { TypingPreset } from "../types";

interface Props {
  presets: TypingPreset[];
  deleted: TypingPreset[];
  activePresetId: string | null;
  onUse: (preset: TypingPreset) => void;
  onRename: (preset: TypingPreset) => void;
  onDelete: (preset: TypingPreset) => void;
  onRestore: (preset: TypingPreset) => void;
  onDeleteForever: (preset: TypingPreset) => void;
}

/** 常用测试文本模板（§6.1.1 建议）；删除后先放进「最近删除」，可恢复 */
export function PresetLibrary(props: Props) {
  const [showDeleted, setShowDeleted] = useState(false);

  return (
    <aside className="preset-library" aria-label="测试模板">
      <h2 className="preset-library-title">测试模板</h2>
      {props.presets.length === 0 ? (
        <p className="muted">还没有模板。写好内容后点「存为模板」，下次直接选择。</p>
      ) : (
        <ul className="preset-list">
          {props.presets.map((preset) => (
            <li
              key={preset.id}
              className={`preset-item${preset.id === props.activePresetId ? " is-active" : ""}`}
            >
              <button type="button" className="preset-use" onClick={() => props.onUse(preset)}>
                <strong>{preset.name}</strong>
                <span className="muted">
                  {summarizePreset(preset.content, PRESET_SUMMARY_LENGTH)}
                </span>
              </button>
              <div className="preset-item-actions">
                <Button variant="ghost" onClick={() => props.onRename(preset)}>
                  重命名
                </Button>
                <Button variant="ghost" onClick={() => props.onDelete(preset)}>
                  删除
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {props.deleted.length > 0 ? (
        <div className="preset-deleted">
          <button
            type="button"
            className="preset-deleted-toggle"
            aria-expanded={showDeleted}
            onClick={() => setShowDeleted((value) => !value)}
          >
            {showDeleted ? "▾" : "▸"} 最近删除（{props.deleted.length}）
          </button>
          {showDeleted ? (
            <ul className="preset-list">
              {props.deleted.map((preset) => (
                <li key={preset.id} className="preset-item is-deleted">
                  <div className="preset-use">
                    <strong>{preset.name}</strong>
                    <span className="muted">30 天后自动清理</span>
                  </div>
                  <div className="preset-item-actions">
                    <Button variant="ghost" onClick={() => props.onRestore(preset)}>
                      恢复
                    </Button>
                    <Button variant="ghost" onClick={() => props.onDeleteForever(preset)}>
                      彻底删除
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
