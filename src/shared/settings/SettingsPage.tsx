import { useState } from "react";
import { PageShell } from "../components/PageShell";
import { guessModelSupportsImages, type VisionSetting } from "../ai/vision";
import { Button } from "../components/Button";
import { testProviderConnection } from "../ai/chat";
import type { AiProviderId } from "../ai/types";
import {
  DEFAULT_MODEL_CONTEXT_LIMIT,
  DEFAULT_PROVIDER_BASE_URLS,
  PRESET_MODEL_CONTEXT_LIMITS,
} from "../constants";
import { useSettingsStore } from "./settingsStore";
import { isTauriRuntime } from "../utils/isTauri";
import { confirmDialog } from "../components/feedback/feedbackStore";
import { DataSafetySection } from "./DataSafetySection";

const PROVIDERS: Array<{ id: AiProviderId; label: string }> = [
  { id: "deepseek", label: "DeepSeek" },
  { id: "grok", label: "Grok（xAI）" },
  { id: "gemini", label: "Gemini（Google）" },
];

export function SettingsPage() {
  const { settings, update, updateProvider, loadWarning, corrupted, resetCorruptedSettings } =
    useSettingsStore();
  const [showKeys, setShowKeys] = useState<Record<AiProviderId, boolean>>({
    deepseek: false,
    grok: false,
    gemini: false,
  });
  const [testResults, setTestResults] = useState<
    Partial<Record<AiProviderId, { ok: boolean; message: string; latencyMs?: number }>>
  >({});
  const [testing, setTesting] = useState<AiProviderId | null>(null);

  const dataDirHint = isTauriRuntime()
    ? "数据保存在本机应用数据目录（SQLite），见下方「数据与备份」。AI 请求由桌面后端发出。"
    : "当前为浏览器预览模式：设置用内存库；「测试连接」需在桌面应用（npm run tauri dev）中验证。";

  const runTest = async (id: AiProviderId) => {
    setTesting(id);
    const p = settings.providers[id];
    const result = await testProviderConnection({
      provider: id,
      apiKey: p.apiKey,
      baseUrl: p.baseUrl || DEFAULT_PROVIDER_BASE_URLS[id],
      model: p.model,
      proxyUrl: settings.customProxyUrl.trim() || undefined,
    });
    setTestResults((prev) => ({ ...prev, [id]: result }));
    setTesting(null);
  };

  return (
    <PageShell title="全局设置">
      {loadWarning ? (
        <div className="settings-warning" role="alert">
          <p>{loadWarning}</p>
          <p className="muted">当前修改只留在内存中，不会写入磁盘，以免覆盖原 Key。</p>
          {corrupted ? (
            <Button
              variant="danger"
              onClick={async () => {
                const ok = await confirmDialog({
                  title: "重置设置？",
                  message: "确认用当前界面上的设置覆盖已损坏的原数据？此操作不可撤销。",
                  confirmLabel: "确认重置",
                  danger: true,
                });
                if (ok) void resetCorruptedSettings();
              }}
            >
              确认重置并覆盖损坏数据
            </Button>
          ) : null}
        </div>
      ) : null}

      <section className="settings-section">
        <h2>应用</h2>
        <label className="field">
          <span>首页标题</span>
          <input
            value={settings.appTitle}
            onChange={(e) => void update({ appTitle: e.target.value })}
          />
        </label>
        <p className="muted">{dataDirHint}</p>
        <fieldset className="color-mode-fieldset">
          <legend>外观</legend>
          {(
            [
              ["light", "浅色"],
              ["dark", "深色"],
              ["system", "跟随系统"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="checkbox-field">
              <input
                type="radio"
                name="color-mode"
                value={value}
                checked={settings.colorMode === value}
                onChange={() => void update({ colorMode: value })}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <p className="muted">
          小说编辑器的护眼背景和夜间深色仍由编辑器工具栏单独选择，不跟这里的外观开关走。
        </p>
      </section>

      <DataSafetySection />

      <section className="settings-section">
        <h2>AI 模型与 API Key</h2>
        <p className="muted">
          API Key 仅保存在本机。Key 以圆点遮挡，可点击显示。三家配置供小说区与雅思区共用。
        </p>

        {PROVIDERS.map(({ id, label }) => {
          const p = settings.providers[id];
          const presetLimit = PRESET_MODEL_CONTEXT_LIMITS[p.model];
          const usingDefaultEstimate = p.contextLimit == null && presetLimit == null;
          const result = testResults[id];
          return (
            <div key={id} className="provider-card">
              <h3>{label}</h3>
              <label className="field">
                <span>API Key</span>
                <div className="field-row">
                  <input
                    type={showKeys[id] ? "text" : "password"}
                    value={p.apiKey}
                    autoComplete="off"
                    onChange={(e) => void updateProvider(id, { apiKey: e.target.value })}
                    placeholder="填写 API Key"
                  />
                  <Button
                    variant="ghost"
                    onClick={() => setShowKeys((s) => ({ ...s, [id]: !s[id] }))}
                  >
                    {showKeys[id] ? "隐藏" : "显示"}
                  </Button>
                </div>
              </label>
              <label className="field">
                <span>接口地址</span>
                <input
                  value={p.baseUrl}
                  onChange={(e) => void updateProvider(id, { baseUrl: e.target.value })}
                  placeholder={DEFAULT_PROVIDER_BASE_URLS[id]}
                />
              </label>
              <label className="field">
                <span>模型名称</span>
                <input
                  value={p.model}
                  onChange={(e) => void updateProvider(id, { model: e.target.value })}
                  placeholder="手动填写，不要写死唯一模型名"
                />
              </label>
              <label className="field">
                <span>上下文上限（token）</span>
                <input
                  type="number"
                  min={1024}
                  value={p.contextLimit ?? presetLimit ?? DEFAULT_MODEL_CONTEXT_LIMIT}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    void updateProvider(id, {
                      contextLimit: Number.isFinite(n) ? n : undefined,
                    });
                  }}
                />
                {usingDefaultEstimate ? (
                  <span className="field-hint">
                    这是默认估计值（{DEFAULT_MODEL_CONTEXT_LIMIT}）
                  </span>
                ) : presetLimit != null && p.contextLimit == null ? (
                  <span className="field-hint">使用预置值 {presetLimit}</span>
                ) : null}
              </label>
              <label className="field">
                <span>支持看图（雅思区附加图片）</span>
                <select
                  value={p.vision ?? "auto"}
                  onChange={(e) =>
                    void updateProvider(id, { vision: e.target.value as VisionSetting })
                  }
                >
                  <option value="auto">
                    自动判断（{guessModelSupportsImages(id, p.model) ? "支持" : "不支持"}）
                  </option>
                  <option value="yes">支持</option>
                  <option value="no">不支持</option>
                </select>
                <span className="field-hint">
                  自动判断按服务商和模型名：Gemini 支持，Grok 的 vision / grok-4 模型支持，DeepSeek
                  不支持。判断不准时可手动指定。
                </span>
              </label>
              <div className="field-row">
                <Button
                  variant="primary"
                  disabled={testing === id}
                  onClick={() => void runTest(id)}
                >
                  {testing === id ? "测试中…" : "测试连接"}
                </Button>
                {result ? (
                  <span className={result.ok ? "test-ok" : "test-fail"}>
                    {result.ok ? "成功" : "失败"}：{result.message}
                    {result.latencyMs != null ? `（${result.latencyMs} ms）` : ""}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}

        <label className="field">
          <span>默认服务商</span>
          <select
            value={settings.defaultProvider}
            onChange={(e) => void update({ defaultProvider: e.target.value as AiProviderId })}
          >
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="settings-section">
        <h2>网络与代理</h2>
        <p className="muted">
          AI 请求默认跟随系统代理（以及 HTTP_PROXY / HTTPS_PROXY）。代理软件开启系统代理或 TUN
          模式时，无需在此再配置。下方自定义代理留空时不影响使用。
        </p>
        <label className="field">
          <span>自定义代理地址（可选）</span>
          <input
            value={settings.customProxyUrl}
            onChange={(e) => void update({ customProxyUrl: e.target.value })}
            placeholder="例如 http://127.0.0.1:7890，留空则跟随系统"
          />
        </label>
      </section>

      <section className="settings-section">
        <h2>上下文与费用</h2>
        <label className="field">
          <span>压缩阈值（占模型上限比例）</span>
          <input
            type="number"
            min={0.1}
            max={0.95}
            step={0.05}
            value={settings.compactThreshold}
            onChange={(e) => void update({ compactThreshold: Number(e.target.value) || 0.6 })}
          />
        </label>
        <label className="field">
          <span>大请求确认阈值（token）</span>
          <input
            type="number"
            min={1000}
            value={settings.largeRequestTokenConfirm}
            onChange={(e) =>
              void update({
                largeRequestTokenConfirm: Number(e.target.value) || 100_000,
              })
            }
          />
        </label>
        <p className="muted">
          累计请求 {settings.totalRequestCount} 次 · 累计估算 token{" "}
          {settings.totalEstimatedTokens.toLocaleString()}
        </p>
        <label className="field checkbox-field">
          <input
            type="checkbox"
            checked={settings.backgroundAiTasksEnabled}
            onChange={(e) => void update({ backgroundAiTasksEnabled: e.target.checked })}
          />
          <span>
            启用后台 AI
            任务（小说区：章节摘要、记录交代事项、自动压缩记忆；雅思区：水平档案更新。关闭后改为在「记忆」面板里手动触发）
          </span>
        </label>
      </section>
    </PageShell>
  );
}
