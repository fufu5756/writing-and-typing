import { beforeEach, describe, expect, it } from "vitest";
import { getDatabase } from "../db/client";
import { useFreshTestDatabase } from "../db/testing";
import { loadSettings, overwriteCorruptedSettings, saveSettings } from "./settingsRepository";
import { createDefaultSettings } from "./types";

describe("settingsRepository corrupt handling", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });

  it("loads empty defaults when no row", async () => {
    const result = await loadSettings();
    expect(result.status).toBe("empty");
  });

  it("round-trips valid settings including api keys", async () => {
    const settings = createDefaultSettings();
    settings.providers.deepseek.apiKey = "sk-test-key";
    await saveSettings(settings);
    const result = await loadSettings();
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.settings.providers.deepseek.apiKey).toBe("sk-test-key");
    }
  });

  it("preserves raw data and warns when JSON is corrupt", async () => {
    const db = await getDatabase();
    await db.execute(
      "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
      ["app_settings_v1", "{not-json", new Date().toISOString()],
    );

    const result = await loadSettings();
    expect(result.status).toBe("corrupt");
    if (result.status !== "corrupt") return;
    expect(result.preservedRaw).toBe("{not-json");
    expect(result.warning).toContain("保留原数据");

    // 普通 load 不得覆盖库中原值
    const rows = await db.select<{ value: string }>(
      "SELECT value FROM app_settings WHERE key = $1",
      ["app_settings_v1"],
    );
    expect(rows[0]?.value).toBe("{not-json");
  });

  it("keeps a saved color mode and falls back when the saved value is unknown", async () => {
    const settings = createDefaultSettings();
    settings.colorMode = "dark";
    await saveSettings(settings);
    const saved = await loadSettings();
    expect(saved.status).toBe("ok");
    if (saved.status === "ok") expect(saved.settings.colorMode).toBe("dark");

    const db = await getDatabase();
    await db.execute(
      "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
      ["app_settings_v1", JSON.stringify({ colorMode: "sepia" }), new Date().toISOString()],
    );
    const fallback = await loadSettings();
    expect(fallback.status).toBe("ok");
    if (fallback.status === "ok") expect(fallback.settings.colorMode).toBe("light");
  });

  it("rewrites only the old default home title and persists the new name", async () => {
    const db = await getDatabase();
    const stored = {
      appTitle: "我的打字空间",
      colorMode: "dark",
      providers: { deepseek: { apiKey: "sk-keep" } },
    };
    await db.execute(
      "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
      ["app_settings_v1", JSON.stringify(stored), new Date().toISOString()],
    );

    const result = await loadSettings();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.settings.appTitle).toBe("墨墨敲敲");
    expect(result.settings.colorMode).toBe("dark");
    expect(result.settings.providers.deepseek.apiKey).toBe("sk-keep");

    const rows = await db.select<{ value: string }>(
      "SELECT value FROM app_settings WHERE key = $1",
      ["app_settings_v1"],
    );
    expect(JSON.parse(rows[0]?.value ?? "{}")).toEqual({
      ...stored,
      appTitle: "墨墨敲敲",
    });
  });

  it("leaves any other saved home title unchanged on load", async () => {
    const db = await getDatabase();
    const stored = { appTitle: "我的写作角", colorMode: "dark" };
    const raw = JSON.stringify(stored);
    await db.execute(
      "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
      ["app_settings_v1", raw, "2026-01-01T00:00:00.000Z"],
    );

    const result = await loadSettings();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.settings.appTitle).toBe("我的写作角");

    const rows = await db.select<{ value: string; updated_at: string }>(
      "SELECT value, updated_at FROM app_settings WHERE key = $1",
      ["app_settings_v1"],
    );
    expect(rows[0]?.value).toBe(raw);
    expect(rows[0]?.updated_at).toBe("2026-01-01T00:00:00.000Z");
  });

  it("overwriteCorruptedSettings writes only when explicitly called", async () => {
    const db = await getDatabase();
    await db.execute(
      "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ($1, $2, $3)",
      ["app_settings_v1", "{broken", new Date().toISOString()],
    );
    const next = createDefaultSettings();
    next.providers.grok.apiKey = "new-key";
    await overwriteCorruptedSettings(next);
    const result = await loadSettings();
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.settings.providers.grok.apiKey).toBe("new-key");
    }
  });
});
