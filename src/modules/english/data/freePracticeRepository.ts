import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { FreePracticePage } from "../types";

interface PageRow {
  id: string;
  notebook_id: string;
  page_number: number;
  content: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const COLUMNS = "id, notebook_id, page_number, content, created_at, updated_at, deleted_at";

function toPage(row: PageRow): FreePracticePage {
  return {
    id: row.id,
    notebookId: row.notebook_id,
    pageNumber: Number(row.page_number),
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

/** 未删除的按页码排列；已删除的按删除时间从新到旧 */
export async function listPageRows(
  notebookId: string,
  deleted: boolean,
): Promise<FreePracticePage[]> {
  const db = await getDatabase();
  const rows = await db.select<PageRow>(
    deleted
      ? `SELECT ${COLUMNS} FROM free_practice_pages WHERE notebook_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`
      : `SELECT ${COLUMNS} FROM free_practice_pages WHERE notebook_id = $1 AND deleted_at IS NULL ORDER BY page_number`,
    [notebookId],
  );
  return rows.map(toPage);
}

/** 新页排在最后（含已删除的页，恢复后不会和新页撞号） */
export async function insertPageRow(notebookId: string): Promise<FreePracticePage> {
  const db = await getDatabase();
  const rows = await db.select<{ max: number | null }>(
    "SELECT MAX(page_number) AS max FROM free_practice_pages WHERE notebook_id = $1",
    [notebookId],
  );
  const now = nowIso();
  const page: FreePracticePage = {
    id: createId(),
    notebookId,
    pageNumber: Number(rows[0]?.max ?? 0) + 1,
    content: "",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.execute(
    `INSERT INTO free_practice_pages (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [page.id, page.notebookId, page.pageNumber, page.content, now, now, null],
  );
  return page;
}

export async function getPageRow(id: string): Promise<FreePracticePage | null> {
  const db = await getDatabase();
  const rows = await db.select<PageRow>(
    `SELECT ${COLUMNS} FROM free_practice_pages WHERE id = $1`,
    [id],
  );
  return rows[0] ? toPage(rows[0]) : null;
}

export async function updatePageContentRow(id: string, content: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE free_practice_pages SET content = $1, updated_at = $2 WHERE id = $3", [
    content,
    nowIso(),
    id,
  ]);
}

export async function setPageDeletedAt(id: string, deletedAt: string | null): Promise<void> {
  const db = await getDatabase();
  await db.execute("UPDATE free_practice_pages SET deleted_at = $1 WHERE id = $2", [deletedAt, id]);
}

export async function deletePageRow(id: string): Promise<void> {
  const db = await getDatabase();
  await db.execute("DELETE FROM free_practice_pages WHERE id = $1 AND deleted_at IS NOT NULL", [
    id,
  ]);
}

export async function purgePagesDeletedBefore(cutoffIso: string): Promise<number> {
  const db = await getDatabase();
  const rows = await db.select<{ count: number }>(
    "SELECT COUNT(*) AS count FROM free_practice_pages WHERE deleted_at IS NOT NULL AND deleted_at < $1",
    [cutoffIso],
  );
  await db.execute(
    "DELETE FROM free_practice_pages WHERE deleted_at IS NOT NULL AND deleted_at < $1",
    [cutoffIso],
  );
  return Number(rows[0]?.count ?? 0);
}
