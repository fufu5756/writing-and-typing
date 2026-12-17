import type { ModuleImportSpec, Row } from "../../../shared/backup/importMerge";

/** 合并导入时另存的副本在名称后加的标记 */
export const IMPORTED_COPY_SUFFIX = "（导入的副本）";

/**
 * 小说区的表在导入备份时怎么合并（§16.2.5）。整本小说连同章节、快照、人物、设定、交代事项为一组；
 * AI 对话是全局记录，不随小说副本改引用；核心记忆按版本历史合并。
 */
export const novelImportSpec: ModuleImportSpec = {
  tables: [
    {
      table: "novels",
      foreignKeyTarget: true,
      referencedBy: [
        { table: "novel_characters", column: "novel_id" },
        { table: "novel_settings", column: "novel_id" },
        { table: "novel_volumes", column: "novel_id" },
        { table: "novel_chapters", column: "novel_id" },
        { table: "novel_author_notes", column: "novel_id" },
      ],
    },
    {
      table: "novel_volumes",
      foreignKeyTarget: true,
      referencedBy: [{ table: "novel_chapters", column: "volume_id" }],
    },
    {
      table: "novel_chapters",
      foreignKeyTarget: true,
      referencedBy: [
        { table: "chapter_revisions", column: "chapter_id" },
        { table: "novel_author_notes", column: "chapter_id" },
        { table: "novel_author_notes", column: "target_chapter_id" },
      ],
    },
    { table: "chapter_revisions" },
    { table: "novel_characters" },
    { table: "novel_settings" },
    {
      table: "novel_chat_messages",
      referencedBy: [{ table: "novel_author_notes", column: "message_id" }],
    },
    { table: "novel_author_notes" },
    { table: "novel_core_memory" },
  ],
  groups: [
    {
      root: "novels",
      members: [
        { table: "novel_volumes", where: "novel_id = $1" },
        { table: "novel_chapters", where: "novel_id = $1" },
        {
          table: "chapter_revisions",
          where: "chapter_id IN (SELECT id FROM novel_chapters WHERE novel_id = $1)",
        },
        { table: "novel_characters", where: "novel_id = $1" },
        { table: "novel_settings", where: "novel_id = $1" },
        { table: "novel_author_notes", where: "novel_id = $1" },
      ],
      copyRoot: (row: Row) => ({ title: `${String(row.title ?? "")}${IMPORTED_COPY_SUFFIX}` }),
      files: [{ table: "novels", column: "cover_file", dir: "covers" }],
    },
  ],
  histories: [
    {
      table: "novel_core_memory",
      latestAgain: () => ({ reason: "restore", created_at: new Date().toISOString() }),
    },
  ],
  counts: [
    { label: "小说", sql: "SELECT COUNT(*) AS n FROM novels WHERE deleted_at IS NULL" },
    { label: "章节", sql: "SELECT COUNT(*) AS n FROM novel_chapters WHERE deleted_at IS NULL" },
  ],
};
