import { describe, expect, it, vi } from "vitest";
import { stripSecretsFromSettingsJson } from "../settings/settingsRepository";
import {
  formatBackupName,
  hasBackupOnDate,
  isoWeekKey,
  parseBackupName,
  selectBackupsToDelete,
} from "./backupPolicy";
import { APP_VERSION } from "../constants";
import { LATEST_SCHEMA_VERSION } from "../db/migrate";
import { createBackup, type BackupDeps } from "./backupService";

const nameOn = (date: string, time = "090000") =>
  `backup-${date}-${time}-app${APP_VERSION}-schema${LATEST_SCHEMA_VERSION}`;

describe("backup naming", () => {
  it("includes local date, time, app version and schema version", () => {
    const name = formatBackupName(new Date(2026, 11, 11, 9, 5, 7), "0.2.0", 2);
    expect(name).toBe("backup-2026-12-11-090507-app0.2.0-schema2");
    expect(parseBackupName(name)).toMatchObject({
      date: "2026-12-11",
      appVersion: "0.2.0",
      schemaVersion: 2,
    });
    expect(parseBackupName("my-own-folder")).toBeNull();
  });

  it("computes ISO weeks across year boundaries", () => {
    expect(isoWeekKey("2026-12-11")).toBe("2026-W50");
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-04")).toBe("2027-W01");
  });
});

describe("backup retention", () => {
  it("keeps the newest 7 daily plus newest of the 4 latest weeks", () => {
    const names: string[] = [];
    for (let day = 1; day <= 40; day += 1) {
      const date = new Date(Date.UTC(2026, 10, day));
      names.push(nameOn(date.toISOString().slice(0, 10)));
    }
    const toDelete = new Set(selectBackupsToDelete(names, 7, 4));
    const kept = names.filter((n) => !toDelete.has(n)).map((n) => parseBackupName(n)!.date);
    // 2026-12-04 … 12-10 为每日；周备份取各周最新：W49 已含在每日中，W48=11-29、W47=11-22
    expect(kept).toEqual([
      "2026-11-22",
      "2026-11-29",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ]);
  });

  it("keeps only the newest backup of a day and ignores foreign folders", () => {
    const names = [nameOn("2026-12-11", "080000"), nameOn("2026-12-11", "200000"), "keep-me"];
    expect(selectBackupsToDelete(names)).toEqual([nameOn("2026-12-11", "080000")]);
  });

  it("detects whether today already has a backup", () => {
    expect(hasBackupOnDate([nameOn("2026-12-10")], "2026-12-11")).toBe(false);
    expect(hasBackupOnDate([nameOn("2026-12-11")], "2026-12-11")).toBe(true);
  });
});

function fakeDeps(existing: string[], overrides: Partial<BackupDeps> = {}) {
  const calls: string[] = [];
  const deps: BackupDeps = {
    now: () => new Date(2026, 11, 11, 10, 0, 0),
    listBackupNames: async () => existing,
    prepare: async (name) => {
      calls.push(`prepare:${name}`);
      return `/data/backups/${name}.partial/typing_suite.db`;
    },
    copyDatabase: async (path) => void calls.push(`copy:${path}`),
    scrubSecrets: async () => void calls.push("scrub"),
    finalize: async (name, manifest) => {
      calls.push(`finalize:${name}`);
      expect(JSON.parse(manifest)).toMatchObject({
        apiKeysIncluded: false,
        schemaVersion: LATEST_SCHEMA_VERSION,
        contents: ["typing_suite.db", "covers/", "ielts-images/"],
      });
    },
    remove: async (name) => void calls.push(`remove:${name}`),
    ...overrides,
  };
  return { deps, calls };
}

describe("backup service", () => {
  it("skips the daily backup when today already has one", async () => {
    const { deps, calls } = fakeDeps([nameOn("2026-12-11")]);
    expect(await createBackup("daily", deps)).toEqual({
      status: "skipped",
      reason: "already-today",
    });
    expect(calls).toEqual([]);
  });

  it("copies, scrubs secrets, finalizes, then prunes old backups", async () => {
    const old = [
      "2026-11-01",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
    ].map((d) => nameOn(d));
    const { deps, calls } = fakeDeps(old);
    const result = await createBackup("daily", deps);
    expect(result.status).toBe("created");
    const name = `backup-2026-12-11-100000-app${APP_VERSION}-schema${LATEST_SCHEMA_VERSION}`;
    expect(calls.slice(0, 4)).toEqual([
      `prepare:${name}`,
      `copy:/data/backups/${name}.partial/typing_suite.db`,
      "scrub",
      `finalize:${name}`,
    ]);
    // 每日保留 12-11、12-08…12-03；周备份保留 W50(12-11)、W49(12-06)、W44(11-01)
    expect(calls.filter((c) => c.startsWith("remove:"))).toEqual([
      `remove:${nameOn("2026-12-01")}`,
      `remove:${nameOn("2026-12-02")}`,
    ]);
  });

  it("a manual backup never removes today's automatic one and is itself never pruned", async () => {
    const today = nameOn("2026-12-11", "080000");
    const { deps, calls } = fakeDeps([
      today,
      `backup-2026-11-01-090000-app${APP_VERSION}-schema${LATEST_SCHEMA_VERSION}-manual`,
    ]);
    const result = await createBackup("manual", deps);
    expect(result).toMatchObject({
      status: "created",
      name: `backup-2026-12-11-100000-app${APP_VERSION}-schema${LATEST_SCHEMA_VERSION}-manual`,
      pruned: [],
    });
    expect(calls.some((c) => c.startsWith("remove:"))).toBe(false);
    expect(
      hasBackupOnDate(
        [`backup-2026-12-11-100000-app${APP_VERSION}-schema${LATEST_SCHEMA_VERSION}-manual`],
        "2026-12-11",
      ),
    ).toBe(false);
  });

  it("removes the half-written copy when scrubbing fails so keys never stay on disk", async () => {
    const { deps, calls } = fakeDeps([], {
      scrubSecrets: vi.fn().mockRejectedValue(new Error("locked")),
    });
    await expect(createBackup("daily", deps)).rejects.toThrow("locked");
    expect(calls.at(-1)).toBe(
      `remove:backup-2026-12-11-100000-app${APP_VERSION}-schema${LATEST_SCHEMA_VERSION}.partial`,
    );
    expect(calls.some((c) => c.startsWith("finalize"))).toBe(false);
  });

  it("a pre-migration backup runs even when today already has a daily backup", async () => {
    const manifests: unknown[] = [];
    const { deps, calls } = fakeDeps([nameOn("2026-12-11", "080000")], {
      finalize: async (name, manifest) => {
        calls.push(`finalize:${name}`);
        manifests.push(JSON.parse(manifest));
      },
    });
    const result = await createBackup("pre-migration", deps, 2);
    const name = `backup-2026-12-11-100000-app${APP_VERSION}-schema2-premigration`;
    expect(result).toEqual({ status: "created", name, pruned: [] });
    expect(calls.slice(0, 4)).toEqual([
      `prepare:${name}`,
      `copy:/data/backups/${name}.partial/typing_suite.db`,
      "scrub",
      `finalize:${name}`,
    ]);
    // 清单记录的是升级前的结构版本，恢复时据此迁移
    expect(manifests[0]).toMatchObject({
      kind: "pre-migration",
      schemaVersion: 2,
      apiKeysIncluded: false,
    });
  });

  it("pre-migration backups are never pruned and do not count as today's daily backup", () => {
    const premigration = `backup-2026-11-01-090000-app${APP_VERSION}-schema2-premigration`;
    const daily = Array.from({ length: 20 }, (_, i) =>
      nameOn(`2026-12-${String(i + 1).padStart(2, "0")}`),
    );
    expect(selectBackupsToDelete([premigration, ...daily])).not.toContain(premigration);
    expect(hasBackupOnDate([premigration], "2026-11-01")).toBe(false);
  });

  it("a failed pre-migration backup leaves no half-written copy and reports the error", async () => {
    const { deps, calls } = fakeDeps([], {
      copyDatabase: vi.fn().mockRejectedValue(new Error("磁盘已满")),
    });
    await expect(createBackup("pre-migration", deps, 2)).rejects.toThrow("磁盘已满");
    expect(calls.at(-1)).toBe(
      `remove:backup-2026-12-11-100000-app${APP_VERSION}-schema2-premigration.partial`,
    );
  });
});

describe("stripSecretsFromSettingsJson", () => {
  it("blanks every provider API key and keeps the rest", () => {
    const raw = JSON.stringify({
      appTitle: "我的",
      providers: { deepseek: { apiKey: "sk-1", model: "m" }, grok: { apiKey: "xai-2" } },
    });
    const cleaned = JSON.parse(stripSecretsFromSettingsJson(raw)!);
    expect(cleaned.providers.deepseek).toEqual({ apiKey: "", model: "m" });
    expect(cleaned.providers.grok.apiKey).toBe("");
    expect(cleaned.appTitle).toBe("我的");
  });

  it("returns null for unparseable settings so the row is dropped", () => {
    expect(stripSecretsFromSettingsJson("{sk-raw")).toBeNull();
  });
});
