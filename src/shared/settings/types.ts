import type { AiProviderId } from "../ai/types";
import type { VisionSetting } from "../ai/vision";
import {
  DEFAULT_COMPACT_THRESHOLD,
  DEFAULT_LARGE_REQUEST_TOKEN_CONFIRM,
  DEFAULT_PROVIDER_BASE_URLS,
  DEFAULT_PROVIDER_MODELS,
  DEFAULT_APP_TITLE,
} from "../constants";
import type { ColorMode } from "../theme/colorMode";

export interface ProviderSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** 模型上下文上限；未填时用保守默认并在 UI 标明（计划书 §8.1） */
  contextLimit?: number;
  /** 当前模型能否看图（雅思区附加图片用）；未填按 auto */
  vision?: VisionSetting;
}

export interface AppSettings {
  appTitle: string;
  providers: Record<AiProviderId, ProviderSettings>;
  defaultProvider: AiProviderId;
  compactThreshold: number;
  largeRequestTokenConfirm: number;
  /** 可选自定义代理；留空跟随系统代理（计划书 §16.3） */
  customProxyUrl: string;
  /** 后台 AI 任务总开关（章节摘要、提取交代事项、自动压缩等）；关闭后改为手动 */
  backgroundAiTasksEnabled: boolean;
  /** 浅色、深色或跟随系统 */
  colorMode: ColorMode;
  totalRequestCount: number;
  totalEstimatedTokens: number;
}

export function createDefaultSettings(): AppSettings {
  return {
    appTitle: DEFAULT_APP_TITLE,
    providers: {
      deepseek: {
        apiKey: "",
        baseUrl: DEFAULT_PROVIDER_BASE_URLS.deepseek,
        model: DEFAULT_PROVIDER_MODELS.deepseek,
      },
      grok: {
        apiKey: "",
        baseUrl: DEFAULT_PROVIDER_BASE_URLS.grok,
        model: DEFAULT_PROVIDER_MODELS.grok,
      },
      gemini: {
        apiKey: "",
        baseUrl: DEFAULT_PROVIDER_BASE_URLS.gemini,
        model: DEFAULT_PROVIDER_MODELS.gemini,
      },
    },
    defaultProvider: "deepseek",
    compactThreshold: DEFAULT_COMPACT_THRESHOLD,
    largeRequestTokenConfirm: DEFAULT_LARGE_REQUEST_TOKEN_CONFIRM,
    customProxyUrl: "",
    backgroundAiTasksEnabled: true,
    colorMode: "light",
    totalRequestCount: 0,
    totalEstimatedTokens: 0,
  };
}
