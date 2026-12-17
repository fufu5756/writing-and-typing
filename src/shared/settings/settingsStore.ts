import { create } from "zustand";
import type { AiProviderId } from "../ai/types";
import { createDefaultSettings, type AppSettings, type ProviderSettings } from "./types";
import { loadSettings, overwriteCorruptedSettings, saveSettings } from "./settingsRepository";

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  /** 设置 JSON 损坏时的提示；存在时禁止普通保存 */
  loadWarning: string | null;
  corrupted: boolean;
  load: () => Promise<void>;
  update: (partial: Partial<AppSettings>) => Promise<void>;
  updateProvider: (id: AiProviderId, partial: Partial<ProviderSettings>) => Promise<void>;
  /** 用户确认后重置并覆盖损坏数据 */
  resetCorruptedSettings: () => Promise<void>;
  /** §16.3 第 4 条：累计请求次数和累计 token 估算 */
  recordAiUsage: (estimatedTokens: number) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: createDefaultSettings(),
  loaded: false,
  loadWarning: null,
  corrupted: false,
  async load() {
    const result = await loadSettings();
    if (result.status === "corrupt") {
      set({
        settings: result.settings,
        loaded: true,
        loadWarning: result.warning,
        corrupted: true,
      });
      return;
    }
    set({
      settings: result.settings,
      loaded: true,
      loadWarning: null,
      corrupted: false,
    });
  },
  async update(partial) {
    if (get().corrupted) {
      // 仅更新内存预览，不写库，避免覆盖损坏前的 API Key
      set({ settings: { ...get().settings, ...partial } });
      return;
    }
    const next = { ...get().settings, ...partial };
    set({ settings: next });
    await saveSettings(next);
  },
  async updateProvider(id, partial) {
    const current = get().settings;
    const next: AppSettings = {
      ...current,
      providers: {
        ...current.providers,
        [id]: { ...current.providers[id], ...partial },
      },
    };
    if (get().corrupted) {
      set({ settings: next });
      return;
    }
    set({ settings: next });
    await saveSettings(next);
  },
  async recordAiUsage(estimatedTokens) {
    const { totalRequestCount, totalEstimatedTokens } = get().settings;
    await get().update({
      totalRequestCount: totalRequestCount + 1,
      totalEstimatedTokens: totalEstimatedTokens + Math.max(0, Math.round(estimatedTokens)),
    });
  },
  async resetCorruptedSettings() {
    const next = get().settings;
    await overwriteCorruptedSettings(next);
    set({ corrupted: false, loadWarning: null, settings: next });
  },
}));
