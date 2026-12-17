import { describe, expect, it, vi } from "vitest";
import { AiError } from "./types";

vi.mock("../utils/isTauri", () => ({
  isTauriRuntime: () => false,
}));

describe("backendHttp outside Tauri", () => {
  it("refuses browser fetch and asks to use desktop app", async () => {
    const { backendHttp } = await import("./backendHttp");
    await expect(
      backendHttp({
        url: "https://example.com",
        method: "POST",
        body: "{}",
      }),
    ).rejects.toBeInstanceOf(AiError);

    await expect(
      backendHttp({
        url: "https://example.com",
        method: "POST",
        body: "{}",
      }),
    ).rejects.toThrow(/桌面应用/);
  });
});
