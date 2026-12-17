import { useEffect } from "react";
import { useSettingsStore } from "../settings/settingsStore";
import { applyResolvedTheme, resolveColorMode } from "./colorMode";

/** 设置加载后按保存的选择应用浅色或深色；跟随系统时监听系统配色变化。 */
export function ThemeController() {
  const mode = useSettingsStore((s) => s.settings.colorMode);
  const loaded = useSettingsStore((s) => s.loaded);

  useEffect(() => {
    if (!loaded) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => applyResolvedTheme(resolveColorMode(mode, media.matches));
    apply();
    if (mode !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [loaded, mode]);

  return null;
}
