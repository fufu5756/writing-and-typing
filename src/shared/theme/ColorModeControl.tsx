import { useSettingsStore } from "../settings/settingsStore";
import { COLOR_MODES, type ColorMode } from "./colorMode";

const LABELS: Record<ColorMode, string> = {
  light: "浅色",
  dark: "深色",
  system: "跟随系统",
};

export function ColorModeControl({ compact = false }: { compact?: boolean }) {
  const mode = useSettingsStore((s) => s.settings.colorMode);
  const update = useSettingsStore((s) => s.update);

  return (
    <label className={compact ? "color-mode-control color-mode-compact" : "color-mode-control"}>
      {compact ? null : <span>外观</span>}
      <select
        aria-label="外观"
        value={mode}
        onChange={(event) => {
          const next = event.target.value;
          if (COLOR_MODES.includes(next as ColorMode)) {
            void update({ colorMode: next as ColorMode });
          }
        }}
      >
        {COLOR_MODES.map((value) => (
          <option key={value} value={value}>
            {LABELS[value]}
          </option>
        ))}
      </select>
    </label>
  );
}
