import { describe, expect, it, vi } from "vitest";

const fakeDb = {
  path: "sqlite:/data/backups/b.partial/typing_suite.db",
  select: vi.fn(),
  execute: vi.fn(),
  close: vi.fn(),
};
const load = vi.fn(async () => fakeDb);

vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load } }));

const { scrubBackupDatabase } = await import("./backupService");

describe("scrubBackupDatabase", () => {
  it("blanks keys, vacuums, and closes only the backup connection", async () => {
    fakeDb.select.mockResolvedValue([
      { value: JSON.stringify({ providers: { deepseek: { apiKey: "sk-secret" } } }) },
    ]);
    await scrubBackupDatabase("/data/backups/b.partial/typing_suite.db");

    expect(load).toHaveBeenCalledWith("sqlite:/data/backups/b.partial/typing_suite.db");
    const update = fakeDb.execute.mock.calls.find(([sql]) => String(sql).startsWith("UPDATE"));
    expect(update?.[1]?.[0]).not.toContain("sk-secret");
    expect(fakeDb.execute.mock.calls.at(-1)?.[0]).toBe("VACUUM");
    expect(fakeDb.close).toHaveBeenCalledWith(fakeDb.path);
  });

  it("drops an unparseable settings row instead of copying it", async () => {
    fakeDb.execute.mockClear();
    fakeDb.select.mockResolvedValue([{ value: "{sk-broken" }]);
    await scrubBackupDatabase("/data/backups/b.partial/typing_suite.db");
    expect(fakeDb.execute.mock.calls[0]?.[0]).toMatch(/^DELETE FROM app_settings/);
  });
});
