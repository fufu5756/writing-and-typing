import type { SqlDatabase } from "../db/migrate";
import { SETTINGS_STORAGE_KEY } from "../settings/settingsRepository";

/**
 * 导入备份（计划书 §16.2.5）的数据处理，只操作「导入副本」数据库，主数据库不动：
 * - 覆盖：副本就是导入后的数据，只把本机的 API Key 写回去（备份里不含 Key）。
 * - 合并：保留双方内容。副本里和本机相同的条目删掉；同一条目两边内容不同时，副本里那份换新 id 另存为副本
 *   （小说、作文整本 / 整篇连同章节、对话等一起换）；最后把本机的全部数据插入副本。
 * 处理完的副本由调用方整体替换主数据库：要么全部成功，要么什么都没变。
 *
 * 各模块用 ModuleImportSpec 描述自己的表（见各模块 logic/importSpec.ts），这里不认识任何具体业务表。
 */

export type Row = Record<string, unknown>;
export type ImageDir = "covers" | "ielts-images";

export interface Reference {
  table: string;
  column: string;
}

export interface TableSpec {
  table: string;
  /** 其他表里存着本表 id 的列（不论有没有建外键）；本表行换 id 时一起改 */
  referencedBy?: Reference[];
  /** 有 SQL 外键指向本表：换 id 要先插入新行、改引用、再删旧行 */
  foreignKeyTarget?: boolean;
  /** 单独另存为副本时要改的列（例如名称加「（导入的副本）」） */
  copyRow?: (row: Row) => Row;
}

export interface GroupSpec {
  /** 整组的根表，例如 novels */
  root: string;
  /** 各成员表选出本组行的 SQL 条件，$1 是根 id */
  members: Array<{ table: string; where: string }>;
  copyRoot: (row: Row) => Row;
  /** 存图片文件名的列：副本换新文件名，免得两份共用一个文件（彻底删除其中一份会删掉文件） */
  files?: Array<{ table: string; column: string; dir: ImageDir }>;
}

/** 按 version 递增的历史表（核心记忆、水平档案）：合并后本机的当前版本仍是当前版本 */
export interface HistorySpec {
  table: string;
  /** 合并后再存一次本机当前版本时要改的列 */
  latestAgain: (row: Row) => Row;
}

/** 有「范围内编号唯一」约束的表（横线本页码）：编号冲突的导入行排到最后 */
export interface NumberedSpec {
  table: string;
  scope: string;
  number: string;
}

export interface ModuleImportSpec {
  /** 本模块全部表，父表在前 */
  tables: TableSpec[];
  groups?: GroupSpec[];
  histories?: HistorySpec[];
  numbered?: NumberedSpec[];
  /** 除 id 外还要求唯一的列：导入行的值本机已有时丢弃导入行 */
  uniqueColumns?: Reference[];
  /** 导入确认框里显示的数量 */
  counts: Array<{ label: string; sql: string }>;
}

export interface FileCopy {
  dir: ImageDir;
  from: string;
  to: string;
}

export interface MergeResult {
  /** 另存为副本的条目数 */
  copies: number;
  /** 两边完全相同、只保留一份的条目数 */
  identical: number;
  fileCopies: FileCopy[];
}

/** 把本机某张表的全部行插入导入副本（桌面端用 ATTACH 一次完成，测试里逐行复制） */
export type CopyCurrentRows = (
  tables: Array<{ table: string; columns: string[] }>,
) => Promise<void>;

export interface MergeOptions {
  newId: () => string;
  now: () => string;
  copyCurrentRows: CopyCurrentRows;
}

const SETTINGS_TABLE = "app_settings";
const RECYCLE_TABLE = "recycle_bin";
const TEMP_NUMBER_OFFSET = 1_000_000_000;

async function columnsOf(db: SqlDatabase, table: string): Promise<string[]> {
  const rows = await db.select<{ name: string }>(`PRAGMA table_info(${table})`);
  return rows.map((row) => row.name);
}

async function selectRows(db: SqlDatabase, sql: string, binds: unknown[] = []): Promise<Row[]> {
  return db.select<Row>(sql, binds);
}

function sameRow(a: Row | undefined, b: Row | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

class StagedEditor {
  private readonly columnCache = new Map<string, string[]>();

  constructor(
    readonly staged: SqlDatabase,
    private readonly specs: Map<string, TableSpec>,
  ) {}

  async columns(table: string): Promise<string[]> {
    let cached = this.columnCache.get(table);
    if (!cached) {
      cached = await columnsOf(this.staged, table);
      this.columnCache.set(table, cached);
    }
    return cached;
  }

  /** 把一行换成新 id（可同时改其他列），并改掉所有指向它的引用 */
  async renameId(table: string, oldId: string, newId: string, overrides: Row = {}): Promise<void> {
    const spec = this.specs.get(table);
    const columns = await this.columns(table);
    const binds: unknown[] = [newId];
    const select = columns.map((column) => {
      if (column === "id") return "$1";
      if (column in overrides) {
        binds.push(overrides[column]);
        return `$${binds.length}`;
      }
      return column;
    });
    binds.push(oldId);
    const oldParam = `$${binds.length}`;
    const updateRefs = async () => {
      for (const ref of spec?.referencedBy ?? []) {
        await this.staged.execute(
          `UPDATE ${ref.table} SET ${ref.column} = $1 WHERE ${ref.column} = $2`,
          [newId, oldId],
        );
      }
      // 回收站条目的 payload 里也存着 id（所属小说、整条人物 / 设定），恢复和彻底删除都靠它
      await this.staged.execute(
        `UPDATE ${RECYCLE_TABLE}
         SET item_id = CASE WHEN item_id = $2 THEN $1 ELSE item_id END,
             payload = replace(payload, '"' || $2 || '"', '"' || $1 || '"')
         WHERE item_id = $2 OR instr(payload, '"' || $2 || '"') > 0`,
        [newId, oldId],
      );
    };
    if (spec?.foreignKeyTarget) {
      await this.staged.execute(
        `INSERT INTO ${table} (${columns.join(", ")}) SELECT ${select.join(", ")} FROM ${table} WHERE id = ${oldParam}`,
        binds,
      );
      await updateRefs();
      await this.staged.execute(`DELETE FROM ${table} WHERE id = $1`, [oldId]);
      return;
    }
    const sets = columns
      .filter((column) => column === "id" || column in overrides)
      .map((column) => `${column} = ${select[columns.indexOf(column)]}`);
    await this.staged.execute(
      `UPDATE ${table} SET ${sets.join(", ")} WHERE id = ${oldParam}`,
      binds,
    );
    await updateRefs();
  }
}

function fileCopyName(newRootId: string, oldName: string): string {
  const name = `copy-${newRootId.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}-${oldName}`;
  return name.slice(0, 128);
}

/**
 * 合并：处理导入副本，使它包含「本机全部数据 + 备份里本机没有的数据（不同的另存副本）」。
 */
export async function prepareMergedDatabase(
  staged: SqlDatabase,
  current: SqlDatabase,
  modules: ModuleImportSpec[],
  options: MergeOptions,
): Promise<MergeResult> {
  const tables = modules.flatMap((m) => m.tables);
  const specs = new Map(tables.map((t) => [t.table, t]));
  const editor = new StagedEditor(staged, specs);
  const result: MergeResult = { copies: 0, identical: 0, fileCopies: [] };
  const handledRoots = new Set<string>();

  // 1. 整组（小说、作文）：同一 id 两边都有时，相同就只留本机的，不同就把导入的整组另存为副本
  for (const group of modules.flatMap((m) => m.groups ?? [])) {
    const stagedRoots = await selectRows(staged, `SELECT id FROM ${group.root}`);
    for (const { id } of stagedRoots) {
      const rootId = String(id);
      const [currentRoot] = await selectRows(current, `SELECT * FROM ${group.root} WHERE id = $1`, [
        rootId,
      ]);
      if (!currentRoot) continue;
      handledRoots.add(`${group.root}:${rootId}`);
      const [stagedRoot] = await selectRows(staged, `SELECT * FROM ${group.root} WHERE id = $1`, [
        rootId,
      ]);
      const memberIds = new Map<string, string[]>();
      let identical = sameRow(stagedRoot, currentRoot);
      for (const member of group.members) {
        const sql = `SELECT * FROM ${member.table} WHERE ${member.where} ORDER BY id`;
        const stagedRows = await selectRows(staged, sql, [rootId]);
        memberIds.set(
          member.table,
          stagedRows.map((row) => String(row.id)),
        );
        if (identical) {
          const currentRows = await selectRows(current, sql, [rootId]);
          identical = JSON.stringify(stagedRows) === JSON.stringify(currentRows);
        }
      }
      if (identical) {
        result.identical += 1;
        for (const member of [...group.members].reverse()) {
          for (const memberId of memberIds.get(member.table) ?? []) {
            await staged.execute(`DELETE FROM ${member.table} WHERE id = $1`, [memberId]);
          }
        }
        await staged.execute(`DELETE FROM ${group.root} WHERE id = $1`, [rootId]);
        continue;
      }

      result.copies += 1;
      const newRootId = options.newId();
      const rootOverrides = group.copyRoot(stagedRoot ?? {});
      for (const file of group.files ?? []) {
        if (file.table !== group.root) continue;
        const oldName = stagedRoot?.[file.column];
        if (typeof oldName === "string" && oldName) {
          const to = fileCopyName(newRootId, oldName);
          rootOverrides[file.column] = to;
          result.fileCopies.push({ dir: file.dir, from: oldName, to });
        }
      }
      await editor.renameId(group.root, rootId, newRootId, rootOverrides);
      // 成员表按模块里登记的父子顺序处理，保证外键始终有效
      for (const table of tables.map((t) => t.table)) {
        const ids = memberIds.get(table);
        if (!ids) continue;
        const fileColumns = (group.files ?? []).filter((f) => f.table === table);
        for (const memberId of ids) {
          const overrides: Row = {};
          if (fileColumns.length > 0) {
            const [row] = await selectRows(staged, `SELECT * FROM ${table} WHERE id = $1`, [
              memberId,
            ]);
            for (const file of fileColumns) {
              const oldName = row?.[file.column];
              if (typeof oldName === "string" && oldName) {
                const to = fileCopyName(newRootId, oldName);
                overrides[file.column] = to;
                result.fileCopies.push({ dir: file.dir, from: oldName, to });
              }
            }
          }
          await editor.renameId(table, memberId, options.newId(), overrides);
        }
      }
    }
  }

  // 2. 其余逐行：相同的只留本机的，不同的另存为副本
  const identicalRows: Array<{ table: string; id: string }> = [];
  for (const spec of tables) {
    const stagedRows = await selectRows(staged, `SELECT * FROM ${spec.table}`);
    for (const row of stagedRows) {
      const id = String(row.id);
      const [currentRow] = await selectRows(current, `SELECT * FROM ${spec.table} WHERE id = $1`, [
        id,
      ]);
      if (!currentRow) continue;
      if (sameRow(row, currentRow)) {
        identicalRows.push({ table: spec.table, id });
        continue;
      }
      if (!handledRoots.has(`${spec.table}:${id}`)) result.copies += 1;
      await editor.renameId(spec.table, id, options.newId(), spec.copyRow?.(row) ?? {});
    }
  }
  for (const { table, id } of identicalRows.reverse()) {
    await staged.execute(`DELETE FROM ${table} WHERE id = $1`, [id]);
    result.identical += 1;
  }

  // 3. 导入行的唯一列与本机重复：丢弃导入行（例如同一条 AI 回复的分数记录）
  for (const unique of modules.flatMap((m) => m.uniqueColumns ?? [])) {
    const values = await selectRows(
      current,
      `SELECT ${unique.column} AS v FROM ${unique.table} WHERE ${unique.column} IS NOT NULL`,
    );
    for (const { v } of values) {
      await staged.execute(`DELETE FROM ${unique.table} WHERE ${unique.column} = $1`, [v]);
    }
  }

  // 4. 编号冲突的导入行排到最后
  for (const numbered of modules.flatMap((m) => m.numbered ?? [])) {
    const { table, scope, number } = numbered;
    const currentRows = await selectRows(
      current,
      `SELECT ${scope} AS s, ${number} AS n FROM ${table}`,
    );
    const taken = new Set(currentRows.map((r) => `${String(r.s)}\u0000${String(r.n)}`));
    const stagedRows = await selectRows(
      staged,
      `SELECT id, ${scope} AS s, ${number} AS n FROM ${table} ORDER BY ${number}`,
    );
    const maxByScope = new Map<string, number>();
    for (const r of [...currentRows, ...stagedRows]) {
      const key = String(r.s);
      maxByScope.set(key, Math.max(maxByScope.get(key) ?? 0, Number(r.n)));
    }
    for (const r of stagedRows) {
      if (!taken.has(`${String(r.s)}\u0000${String(r.n)}`)) continue;
      const next = (maxByScope.get(String(r.s)) ?? 0) + 1;
      maxByScope.set(String(r.s), next);
      await staged.execute(`UPDATE ${table} SET ${number} = $1 WHERE id = $2`, [next, r.id]);
    }
  }

  // 5. 历史表：导入的版本接在本机版本后面，再存一次本机当前版本，让它仍是当前版本
  for (const history of modules.flatMap((m) => m.histories ?? [])) {
    const { table } = history;
    const stagedRows = await selectRows(staged, `SELECT id FROM ${table} ORDER BY version`);
    const [latest] = await selectRows(
      current,
      `SELECT * FROM ${table} ORDER BY version DESC LIMIT 1`,
    );
    if (stagedRows.length === 0 || !latest) continue;
    const base = Number(latest.version);
    await staged.execute(`UPDATE ${table} SET version = version + ${TEMP_NUMBER_OFFSET}`);
    let version = base;
    for (const { id } of stagedRows) {
      version += 1;
      await staged.execute(`UPDATE ${table} SET version = $1 WHERE id = $2`, [version, id]);
    }
    const again: Row = {
      ...latest,
      ...history.latestAgain(latest),
      id: options.newId(),
      version: version + 1,
    };
    const columns = await editor.columns(table);
    await staged.execute(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
      columns.map((column) => again[column] ?? null),
    );
  }

  // 6. 本机的全部数据插入副本；设置保持本机的
  const copyList: Array<{ table: string; columns: string[] }> = [];
  for (const spec of tables)
    copyList.push({ table: spec.table, columns: await editor.columns(spec.table) });
  copyList.push({ table: RECYCLE_TABLE, columns: await editor.columns(RECYCLE_TABLE) });
  await staged.execute(`DELETE FROM ${SETTINGS_TABLE}`);
  copyList.push({ table: SETTINGS_TABLE, columns: await editor.columns(SETTINGS_TABLE) });
  await dedupeRecycleBin(staged, current, options.newId);
  await options.copyCurrentRows(copyList);
  return result;
}

/**
 * 和本机相同的回收站条目只留本机的；同一 id 但内容不同（属于另存为副本的小说等）的换新 id 保留，
 * 否则副本里已删除的章节会既不显示也无法恢复。条目仍指向和本机相同的被删对象时（人物、设定整条存在
 * payload 里），连同 payload 里的 id 一起换新，免得两边都恢复时撞 id。
 */
async function dedupeRecycleBin(
  staged: SqlDatabase,
  current: SqlDatabase,
  newId: () => string,
): Promise<void> {
  const rows = await selectRows(current, `SELECT * FROM ${RECYCLE_TABLE}`);
  for (const currentRow of rows) {
    const id = String(currentRow.id);
    const [stagedRow] = await selectRows(staged, `SELECT * FROM ${RECYCLE_TABLE} WHERE id = $1`, [
      id,
    ]);
    if (!stagedRow) continue;
    if (sameRow(stagedRow, currentRow)) {
      await staged.execute(`DELETE FROM ${RECYCLE_TABLE} WHERE id = $1`, [id]);
      continue;
    }
    const itemId = String(stagedRow.item_id);
    const freshItemId = itemId === String(currentRow.item_id) ? newId() : itemId;
    await staged.execute(
      `UPDATE ${RECYCLE_TABLE}
       SET id = $1, item_id = $2, payload = replace(payload, '"' || $3 || '"', '"' || $2 || '"')
       WHERE id = $4`,
      [newId(), freshItemId, itemId, id],
    );
  }
}

/** 覆盖：副本就是导入后的数据；备份里没有 API Key，把本机的 Key 写回副本的设置 */
export async function prepareOverwriteDatabase(
  staged: SqlDatabase,
  current: SqlDatabase,
): Promise<void> {
  const select = `SELECT value FROM ${SETTINGS_TABLE} WHERE key = $1`;
  const [currentRow] = await current.select<{ value: string }>(select, [SETTINGS_STORAGE_KEY]);
  if (!currentRow) return;
  const [stagedRow] = await staged.select<{ value: string }>(select, [SETTINGS_STORAGE_KEY]);
  let merged = currentRow.value;
  if (stagedRow) {
    try {
      const mine = JSON.parse(currentRow.value) as {
        providers?: Record<string, { apiKey?: string }>;
      };
      const theirs = JSON.parse(stagedRow.value) as {
        providers?: Record<string, { apiKey?: string }>;
      };
      for (const [name, provider] of Object.entries(theirs.providers ?? {})) {
        const key = mine.providers?.[name]?.apiKey;
        if (provider && typeof provider === "object" && key) provider.apiKey = key;
      }
      merged = JSON.stringify(theirs);
    } catch {
      merged = currentRow.value;
    }
  }
  await staged.execute(
    `INSERT OR REPLACE INTO ${SETTINGS_TABLE} (key, value, updated_at) VALUES ($1, $2, $3)`,
    [SETTINGS_STORAGE_KEY, merged, new Date().toISOString()],
  );
}

export async function countImportContents(
  db: SqlDatabase,
  modules: ModuleImportSpec[],
): Promise<Array<{ label: string; count: number }>> {
  const result: Array<{ label: string; count: number }> = [];
  for (const { label, sql } of modules.flatMap((m) => m.counts)) {
    const rows = await db.select<{ n: number }>(sql);
    result.push({ label, count: Number(rows[0]?.n ?? 0) });
  }
  return result;
}

/** 测试和浏览器预览用：逐行把本机数据插入副本 */
export function copyRowsBetween(from: SqlDatabase, to: SqlDatabase): CopyCurrentRows {
  return async (tables) => {
    for (const { table, columns } of tables) {
      const rows = await from.select<Row>(`SELECT ${columns.join(", ")} FROM ${table}`);
      const placeholders = columns.map((_, i) => `$${i + 1}`).join(", ");
      for (const row of rows) {
        await to.execute(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`,
          columns.map((column) => row[column] ?? null),
        );
      }
    }
  };
}
