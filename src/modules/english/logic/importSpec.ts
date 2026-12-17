import type { ModuleImportSpec, Row } from "../../../shared/backup/importMerge";

/** 英文打字区的表在导入备份时怎么合并（§16.2.5）：逐行合并，横线本页码冲突的导入页排到最后 */
export const englishImportSpec: ModuleImportSpec = {
  tables: [
    {
      table: "typing_presets",
      copyRow: (row: Row) => ({ name: `${String(row.name ?? "")}（导入的副本）` }),
    },
    { table: "typing_test_results" },
    { table: "free_practice_pages" },
  ],
  numbered: [{ table: "free_practice_pages", scope: "notebook_id", number: "page_number" }],
  counts: [
    { label: "打字模板", sql: "SELECT COUNT(*) AS n FROM typing_presets WHERE deleted_at IS NULL" },
    { label: "打字记录", sql: "SELECT COUNT(*) AS n FROM typing_test_results" },
    {
      label: "横线本页",
      sql: "SELECT COUNT(*) AS n FROM free_practice_pages WHERE deleted_at IS NULL",
    },
  ],
};
