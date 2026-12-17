import { contextLimitOf } from "../../../shared/ai/background";
import type { AiProviderId } from "../../../shared/ai/types";
import { modelSupportsImages } from "../../../shared/ai/vision";
import type { ChatSendEnv } from "../../../shared/components/AiChatWindow/chatSession";
import { confirmDialog } from "../../../shared/components/feedback/feedbackStore";
import { useSettingsStore } from "../../../shared/settings/settingsStore";
import { COMPARE_REWRITE_ACTION } from "./aiPrompt";
import { buildIeltsRequest } from "./contextAssembly";
import { getIeltsChatSession } from "../store/ieltsChatSessions";

function sendEnv(essayId: string): ChatSendEnv {
  const settings = useSettingsStore.getState().settings;
  const configured = (Object.keys(settings.providers) as AiProviderId[]).filter(
    (id) => settings.providers[id].apiKey.trim().length > 0,
  );
  const provider = configured.includes(settings.defaultProvider)
    ? settings.defaultProvider
    : (configured[0] ?? settings.defaultProvider);
  const providerSettings = settings.providers[provider];
  return {
    provider,
    model: providerSettings.model,
    apiKey: providerSettings.apiKey,
    baseUrl: providerSettings.baseUrl,
    proxyUrl: settings.customProxyUrl || undefined,
    contextLimit: contextLimitOf(providerSettings),
    confirmThreshold: settings.largeRequestTokenConfirm,
    supportsImages: modelSupportsImages(provider, providerSettings),
    buildRequest: (input) => buildIeltsRequest(essayId, input),
    confirm: (message) => confirmDialog({ title: "确认发送？", message, confirmLabel: "仍要发送" }),
    recordUsage: (tokens) => useSettingsStore.getState().recordAiUsage(tokens),
  };
}

/**
 * 请 AI 对比原稿、上次批改和重写稿。走这篇作文自己的对话，
 * 离开页面或收起小窗口不中断；只有关闭软件、点「停止」或 60 秒没有新内容才结束。
 */
export async function askRewriteCompare(essayId: string): Promise<boolean> {
  const session = getIeltsChatSession(essayId);
  if (session.getState().streaming) return false;
  const started = await session.send(
    "请对比原稿、上次批改意见和我的重写稿，说明进步和仍需改进的地方。",
    sendEnv(essayId),
    {
      action: COMPARE_REWRITE_ACTION,
    },
  );
  if (!started) {
    const reason = session.getState().error;
    if (reason) throw new Error(reason);
  }
  return started;
}
