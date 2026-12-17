import { describe, expect, it } from "vitest";
import { errorMessage } from "./feedbackStore";

describe("errorMessage", () => {
  it("explains common SQLite failures in Chinese and keeps the original text", () => {
    expect(
      errorMessage(new Error("error returned from database: (code: 5) database is locked")),
    ).toBe("数据库正被其他程序占用（error returned from database: (code: 5) database is locked）");
    expect(errorMessage("database or disk is full")).toBe(
      "磁盘空间不足（database or disk is full）",
    );
    expect(errorMessage(new Error("正文：database is locked"))).toBe(
      "正文：数据库正被其他程序占用（database is locked）",
    );
  });

  it("passes other messages through unchanged", () => {
    expect(errorMessage(new Error("网络连接失败"))).toBe("网络连接失败");
    expect(errorMessage(42)).toBe("42");
  });
});
