import type { ModuleImportSpec, Row } from "../../../shared/backup/importMerge";
import { essayLabel } from "./essayLabel";

/**
 * 雅思区的表在导入备份时怎么合并（§16.2.5）。一篇作文连同对话、图片、记忆、批改版本、分数记录为一组；
 * 水平档案按版本历史合并，合并后本机的当前档案仍是当前版本。
 */
export const ieltsImportSpec: ModuleImportSpec = {
  tables: [
    {
      table: "ielts_essays",
      referencedBy: [
        { table: "ielts_chat_messages", column: "essay_id" },
        { table: "ielts_chat_images", column: "essay_id" },
        { table: "ielts_essay_memory", column: "essay_id" },
        { table: "ielts_essay_versions", column: "essay_id" },
        { table: "ielts_essay_rewrites", column: "essay_id" },
        { table: "ielts_score_records", column: "essay_id" },
      ],
    },
    {
      table: "ielts_chat_messages",
      referencedBy: [
        { table: "ielts_chat_images", column: "message_id" },
        { table: "ielts_score_records", column: "message_id" },
      ],
    },
    { table: "ielts_chat_images" },
    { table: "ielts_essay_memory" },
    { table: "ielts_essay_versions" },
    { table: "ielts_essay_rewrites" },
    { table: "ielts_score_records" },
    { table: "ielts_profile_versions" },
    { table: "ielts_phrase_book" },
  ],
  groups: [
    {
      root: "ielts_essays",
      members: [
        { table: "ielts_chat_messages", where: "essay_id = $1" },
        { table: "ielts_chat_images", where: "essay_id = $1" },
        { table: "ielts_essay_memory", where: "essay_id = $1" },
        { table: "ielts_essay_versions", where: "essay_id = $1" },
        { table: "ielts_essay_rewrites", where: "essay_id = $1" },
        { table: "ielts_score_records", where: "essay_id = $1" },
      ],
      copyRoot: (row: Row) => {
        const label = essayLabel({
          title: String(row.title ?? ""),
          topic: String(row.topic ?? ""),
        });
        return { title: `${label}（导入的副本）` };
      },
      files: [{ table: "ielts_chat_images", column: "file_name", dir: "ielts-images" }],
    },
  ],
  histories: [
    {
      table: "ielts_profile_versions",
      latestAgain: () => ({
        reason: "restore",
        summary: "合并导入备份后，保留本机的当前档案",
        created_at: new Date().toISOString(),
      }),
    },
  ],
  uniqueColumns: [{ table: "ielts_score_records", column: "message_id" }],
  counts: [
    { label: "雅思作文", sql: "SELECT COUNT(*) AS n FROM ielts_essays WHERE deleted_at IS NULL" },
    { label: "分数记录", sql: "SELECT COUNT(*) AS n FROM ielts_score_records" },
    { label: "短语本", sql: "SELECT COUNT(*) AS n FROM ielts_phrase_book" },
  ],
};
