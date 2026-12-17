// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MigrationBackupError } from "../shared/db/migrate";

const getDatabase = vi.fn();
vi.mock("../shared/db/client", () => ({ getDatabase: () => getDatabase() }));

const { App } = await import("./App");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  getDatabase.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("App boot", () => {
  it("explains that the upgrade was stopped when the pre-migration backup fails, and retries", async () => {
    getDatabase.mockRejectedValue(new MigrationBackupError(3, 4, new Error("磁盘已满")));
    act(() => root.render(<App />));
    await settle();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.querySelector("h1")?.textContent).toBe("数据升级已暂停");
    expect(alert?.textContent).toContain("本次没有升级数据库");
    expect(alert?.textContent).toContain("磁盘已满");

    const retry = [...container.querySelectorAll("button")].find((b) => b.textContent === "重试");
    act(() => retry?.click());
    await settle();
    expect(getDatabase).toHaveBeenCalledTimes(2);
  });

  it("shows other startup errors as a generic failure", async () => {
    getDatabase.mockRejectedValue(new Error("文件损坏"));
    act(() => root.render(<App />));
    await settle();
    expect(container.querySelector("h1")?.textContent).toBe("启动失败");
    expect(container.textContent).toContain("文件损坏");
  });
});
