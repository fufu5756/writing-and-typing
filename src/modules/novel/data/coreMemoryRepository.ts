import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { CoreMemoryReason, CoreMemoryVersion } from "../types";

interface MemoryRow {
  id: string;
  version: number;
  content: string;
  edited_by_user: number;
  user_lines: string;
  reason: CoreMemoryReason;
  created_at: string;
}

function parseLines(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function toVersion(row: MemoryRow): CoreMemoryVersion {
  return {
    id: row.id,
    version: row.version,
    content: row.content,
    editedByUser: row.edited_by_user === 1,
    userLines: parseLines(row.user_lines),
    reason: row.reason,
    createdAt: row.created_at,
  };
}

const COLUMNS = "id, version, content, edited_by_user, user_lines, reason, created_at";

export async function getLatestCoreMemory(): Promise<CoreMemoryVersion | null> {
  const db = await getDatabase();
  const rows = await db.select<MemoryRow>(
    `SELECT ${COLUMNS} FROM novel_core_memory ORDER BY version DESC LIMIT 1`,
  );
  return rows[0] ? toVersion(rows[0]) : null;
}

/** 新的在前 */
export async function listCoreMemoryVersions(): Promise<CoreMemoryVersion[]> {
  const db = await getDatabase();
  const rows = await db.select<MemoryRow>(
    `SELECT ${COLUMNS} FROM novel_core_memory ORDER BY version DESC`,
  );
  return rows.map(toVersion);
}

export async function insertCoreMemoryVersion(params: {
  content: string;
  editedByUser: boolean;
  userLines: string[];
  reason: CoreMemoryReason;
}): Promise<CoreMemoryVersion> {
  const db = await getDatabase();
  const latest = await getLatestCoreMemory();
  const version: CoreMemoryVersion = {
    id: createId(),
    version: (latest?.version ?? 0) + 1,
    content: params.content,
    editedByUser: params.editedByUser,
    userLines: params.userLines,
    reason: params.reason,
    createdAt: nowIso(),
  };
  await db.execute(
    `INSERT INTO novel_core_memory (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      version.id,
      version.version,
      version.content,
      version.editedByUser ? 1 : 0,
      JSON.stringify(version.userLines),
      version.reason,
      version.createdAt,
    ],
  );
  return version;
}
