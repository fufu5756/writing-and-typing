import type { ProviderSettings } from "../settings/types";
import type { AiProviderId } from "./types";

/** 设置页「支持看图」：auto 按服务商和模型名判断，可手动改成支持 / 不支持 */
export type VisionSetting = "auto" | "yes" | "no";

/** Grok 的视觉模型名里带 vision，grok-4 系列本身支持图片输入 */
const GROK_VISION_MODEL = /vision|grok-4/i;

/** 按服务商和模型名判断（模型名会更新，判断不准时可在设置页手动指定） */
export function guessModelSupportsImages(provider: AiProviderId, model: string): boolean {
  switch (provider) {
    case "gemini":
      return true;
    case "grok":
      return GROK_VISION_MODEL.test(model);
    case "deepseek":
      return false;
  }
}

export function modelSupportsImages(provider: AiProviderId, settings: ProviderSettings): boolean {
  if (settings.vision === "yes") return true;
  if (settings.vision === "no") return false;
  return guessModelSupportsImages(provider, settings.model);
}
