import { getDatabase } from "../../../shared/db/client";
import { createId, nowIso } from "../../../shared/utils/id";
import type { IeltsProfileVersion, ProfileReason } from "../types";

interface ProfileRow {
  id: string;
  version: number;
  content: string;
  target_band: number | null;
  user_lines: string;
  edited_by_user: number;
  reason: ProfileReason;
  summary: string;
  created_at: string;
}

const COLUMNS =
  "id, version, content, target_band, user_lines, edited_by_user, reason, summary, created_at";

function parseLines(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function toVersion(row: ProfileRow): IeltsProfileVersion {
  return {
    id: row.id,
    version: row.version,
    content: row.content,
    targetBand: row.target_band,
    userLines: parseLines(row.user_lines),
    editedByUser: row.edited_by_user === 1,
    reason: row.reason,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

/** 全局水平档案（§7.5）：最新一版就是当前档案 */
export async function getLatestProfile(): Promise<IeltsProfileVersion | null> {
  const db = await getDatabase();
  const rows = await db.select<ProfileRow>(
    `SELECT ${COLUMNS} FROM ielts_profile_versions ORDER BY version DESC LIMIT 1`,
  );
  return rows[0] ? toVersion(rows[0]) : null;
}

/** 新的在前 */
export async function listProfileVersions(): Promise<IeltsProfileVersion[]> {
  const db = await getDatabase();
  const rows = await db.select<ProfileRow>(
    `SELECT ${COLUMNS} FROM ielts_profile_versions ORDER BY version DESC`,
  );
  return rows.map(toVersion);
}

export async function getProfileVersion(id: string): Promise<IeltsProfileVersion | null> {
  const db = await getDatabase();
  const rows = await db.select<ProfileRow>(
    `SELECT ${COLUMNS} FROM ielts_profile_versions WHERE id = $1`,
    [id],
  );
  return rows[0] ? toVersion(rows[0]) : null;
}

export async function insertProfileVersion(params: {
  content: string;
  targetBand: number | null;
  userLines: string[];
  editedByUser: boolean;
  reason: ProfileReason;
  summary?: string;
}): Promise<IeltsProfileVersion> {
  const db = await getDatabase();
  const latest = await getLatestProfile();
  const version: IeltsProfileVersion = {
    id: createId(),
    version: (latest?.version ?? 0) + 1,
    content: params.content,
    targetBand: params.targetBand,
    userLines: params.userLines,
    editedByUser: params.editedByUser,
    reason: params.reason,
    summary: params.summary ?? "",
    createdAt: nowIso(),
  };
  await db.execute(
    `INSERT INTO ielts_profile_versions (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      version.id,
      version.version,
      version.content,
      version.targetBand,
      JSON.stringify(version.userLines),
      version.editedByUser ? 1 : 0,
      version.reason,
      version.summary,
      version.createdAt,
    ],
  );
  return version;
}
