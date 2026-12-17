import type { Migration } from "../migrate";

/**
 * 阶段 6 前：打字测试记录逐次打错的字符（含之后被 Backspace 删掉重打的），供阶段 8 的错键统计使用（§6.1.9）。
 * `error_log` 为 JSON 数组 `[{ position, expected, typed, offsetMs }]`，与结果同一行写入。
 * 之前保存的记录没有这份数据，保持 NULL（与「没有打错」的 `[]` 区分）。
 */
export const migration005TypingErrorLog: Migration = {
  version: 5,
  name: "typing_error_log",
  async up(db) {
    // ALTER 不能用 IF NOT EXISTS；中途崩溃后重跑迁移时要能跳过已加的列
    const columns = await db.select<{ name: string }>("PRAGMA table_info(typing_test_results)");
    if (!columns.some((column) => column.name === "error_log")) {
      await db.execute("ALTER TABLE typing_test_results ADD COLUMN error_log TEXT");
    }
  },
};
