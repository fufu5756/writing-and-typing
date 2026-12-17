import { useCallback, useEffect, useState } from "react";
import {
  confirmDialog,
  errorMessage,
  promptDialog,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { PRESET_NAME_MAX_LENGTH } from "../constants";
import {
  deletePreset,
  deletePresetForever,
  listDeletedPresets,
  listPresets,
  renamePreset,
  restorePreset,
  savePresetAsTemplate,
  updatePresetContent,
} from "../logic/typingService";
import type { TypingPreset } from "../types";

/** 默认模板名：内容的前几个英文单词 */
function suggestName(content: string): string {
  return content.trim().split(/\s+/).slice(0, 4).join(" ").slice(0, PRESET_NAME_MAX_LENGTH);
}

async function run<T>(action: () => Promise<T>, failure: string): Promise<T | null> {
  try {
    return await action();
  } catch (error) {
    showToast(`${failure}：${errorMessage(error)}`, "error");
    return null;
  }
}

export function usePresetLibrary() {
  const [presets, setPresets] = useState<TypingPreset[]>([]);
  const [deleted, setDeleted] = useState<TypingPreset[]>([]);

  const refresh = useCallback(async () => {
    const [active, removed] = await Promise.all([listPresets(), listDeletedPresets()]);
    setPresets(active);
    setDeleted(removed);
  }, []);

  useEffect(() => {
    void run(refresh, "读取模板失败");
  }, [refresh]);

  const saveAsNew = async (content: string): Promise<TypingPreset | null> => {
    const name = await promptDialog({
      title: "存为模板",
      message: "给这段测试内容起个名字，下次可以直接选择。",
      defaultValue: suggestName(content),
      confirmLabel: "保存",
    });
    if (name === null) return null;
    const preset = await run(() => savePresetAsTemplate(name, content), "保存模板失败");
    if (preset) {
      showToast(`已保存模板「${preset.name}」`, "success");
      await refresh();
    }
    return preset;
  };

  const saveInto = async (preset: TypingPreset, content: string) => {
    const ok = await run(() => updatePresetContent(preset.id, content), "更新模板失败");
    if (ok !== null) {
      showToast(`已更新模板「${preset.name}」`, "success");
      await refresh();
    }
  };

  const rename = async (preset: TypingPreset) => {
    const name = await promptDialog({
      title: "重命名模板",
      defaultValue: preset.name,
      confirmLabel: "保存",
    });
    if (name === null) return;
    await run(() => renamePreset(preset.id, name), "重命名失败");
    await refresh();
  };

  const remove = async (preset: TypingPreset): Promise<boolean> => {
    const ok = await confirmDialog({
      title: `删除模板「${preset.name}」？`,
      message: "删除后放进「最近删除」，30 天内可以恢复。已有的测试记录不受影响。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return false;
    const done = await run(() => deletePreset(preset.id), "删除失败");
    await refresh();
    if (done !== null) showToast("已删除，可在「最近删除」中恢复", "info");
    return done !== null;
  };

  const restore = async (preset: TypingPreset) => {
    await run(() => restorePreset(preset.id), "恢复失败");
    await refresh();
  };

  const removeForever = async (preset: TypingPreset) => {
    const ok = await confirmDialog({
      title: `彻底删除模板「${preset.name}」？`,
      message: "彻底删除后无法恢复。",
      confirmLabel: "彻底删除",
      danger: true,
    });
    if (!ok) return;
    await run(() => deletePresetForever(preset.id), "删除失败");
    await refresh();
  };

  return { presets, deleted, saveAsNew, saveInto, rename, remove, restore, removeForever };
}
