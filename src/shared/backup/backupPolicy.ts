import { BACKUP_KEEP_DAILY, BACKUP_KEEP_WEEKLY } from "../constants";

/**
 * 自动备份的命名与保留规则（计划书 §16.2.4）。
 * 备份名：backup-YYYY-MM-DD-HHmmss-app<版本>-schema<结构版本>，日期按本机时区。
 */

const NAME_PATTERN = /^backup-(\d{4})-(\d{2})-(\d{2})-(\d{6})-app([0-9A-Za-z.]+)-schema(\d+)$/;

export interface ParsedBackupName {
  name: string;
  /** YYYY-MM-DD（本地日期） */
  date: string;
  /** 可直接按字符串比较先后 */
  sortKey: string;
  appVersion: string;
  schemaVersion: number;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export type BackupNameSuffix = "manual" | "premigration" | "preimport";

/**
 * 手动备份带 `-manual`、升级前备份带 `-premigration`、导入前备份带 `-preimport` 后缀：不参与保留规则（不会被自动删除），
 * 也不算当天的自动备份。
 */
export function formatBackupName(
  date: Date,
  appVersion: string,
  schemaVersion: number,
  suffix?: BackupNameSuffix,
): string {
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const base = `backup-${localDateKey(date)}-${time}-app${appVersion}-schema${schemaVersion}`;
  return suffix ? `${base}-${suffix}` : base;
}

export function parseBackupName(name: string): ParsedBackupName | null {
  const match = NAME_PATTERN.exec(name);
  if (!match) return null;
  const [, year, month, day, time, appVersion, schema] = match;
  const date = `${year}-${month}-${day}`;
  return {
    name,
    date,
    sortKey: `${date}-${time}`,
    appVersion: appVersion ?? "",
    schemaVersion: Number(schema),
  };
}

/** ISO 周（周一开始），如 2026-W50 */
export function isoWeekKey(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const weekYear = date.getUTCFullYear();
  const yearStart = Date.UTC(weekYear, 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${weekYear}-W${pad(week)}`;
}

export function hasBackupOnDate(names: string[], dateKey: string): boolean {
  return names.some((name) => parseBackupName(name)?.date === dateKey);
}

function newestPerGroup(
  backups: ParsedBackupName[],
  groupOf: (backup: ParsedBackupName) => string,
  keepGroups: number,
): string[] {
  const newestFirst = [...backups].sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const backup of newestFirst) {
    const group = groupOf(backup);
    if (seen.has(group)) continue;
    if (seen.size >= keepGroups) break;
    seen.add(group);
    kept.push(backup.name);
  }
  return kept;
}

/**
 * 保留：最近 7 个有备份的日子各取当天最新一份 + 最近 4 个有备份的周各取该周最新一份。
 * 其余删除。手动备份和名字不符合规则的目录（例如用户自己放进去的）一律不动。
 */
export function selectBackupsToDelete(
  names: string[],
  keepDaily: number = BACKUP_KEEP_DAILY,
  keepWeekly: number = BACKUP_KEEP_WEEKLY,
): string[] {
  const parsed = names
    .map(parseBackupName)
    .filter((item): item is ParsedBackupName => item !== null);
  const keep = new Set([
    ...newestPerGroup(parsed, (b) => b.date, keepDaily),
    ...newestPerGroup(parsed, (b) => isoWeekKey(b.date), keepWeekly),
  ]);
  return parsed.filter((b) => !keep.has(b.name)).map((b) => b.name);
}
