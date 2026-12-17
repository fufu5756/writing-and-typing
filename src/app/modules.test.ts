import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../shared/db/client";
import { useFreshTestDatabase } from "../shared/db/testing";
import { APP_MODULES } from "./modules";

const MODULES_DIR = join(__dirname, "..", "modules");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("module registry", () => {
  afterEach(() => setDatabaseForTests(null));

  it("registers three independent modules with routes", () => {
    expect(APP_MODULES).toHaveLength(3);
    expect(APP_MODULES.map((m) => m.id).sort()).toEqual(["english", "ielts", "novel"]);
    expect(APP_MODULES.every((m) => m.path.startsWith("/"))).toBe(true);
  });

  it("shows the real novel count on the home card", async () => {
    await useFreshTestDatabase();
    const novel = APP_MODULES.find((m) => m.id === "novel");
    expect(await novel?.getStatLabel()).toBe("小说 0 本");
  });

  it("shows the typing test state on the English card and cleans old templates at startup", async () => {
    await useFreshTestDatabase();
    const english = APP_MODULES.find((m) => m.id === "english");
    expect(await english?.getStatLabel()).toBe("暂无测试记录");
    await expect(english?.onStartup?.()).resolves.toBeUndefined();
  });

  it("shows the essay count on the IELTS card and purges expired essays at startup", async () => {
    await useFreshTestDatabase();
    const ielts = APP_MODULES.find((m) => m.id === "ielts");
    expect(ielts?.path).toBe("/ielts");
    expect(await ielts?.getStatLabel()).toBe("作文 0 篇");
    await expect(ielts?.onStartup?.()).resolves.toBeUndefined();
  });

  it("modules never import each other (§12.2)", () => {
    const moduleIds = readdirSync(MODULES_DIR);
    const violations: string[] = [];
    for (const id of moduleIds) {
      const others = moduleIds.filter((other) => other !== id);
      for (const file of sourceFiles(join(MODULES_DIR, id))) {
        const source = readFileSync(file, "utf8");
        for (const other of others) {
          if (
            new RegExp(`from\\s+["'][^"']*modules/${other}[/"']`).test(source) ||
            source.includes(`"../../${other}/`)
          ) {
            violations.push(`${relative(MODULES_DIR, file)} → ${other}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
