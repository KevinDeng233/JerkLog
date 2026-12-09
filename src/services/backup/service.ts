import { db, type JerkLogDB } from '../../db/database';
import { UserError } from '../../lib/errors';
import { operation } from '../../lib/operations';
import {
  backupTables,
  canonical,
  parseBackup,
  validateBackup,
  MAX_BACKUP_BYTES,
  type Backup,
  type BackupData,
  type BackupTable,
} from './format';

export type Counts = Record<BackupTable, number>;
export interface Preview {
  kind: 'restore' | 'clear';
  current: Counts;
  incoming?: Counts;
  exportedAt?: string;
}
type Snapshot = { data: BackupData; generation: number };
type Prepared = { baseline: string; backup?: Backup };
const counts = (data: BackupData): Counts =>
  Object.fromEntries(backupTables.map((t) => [t, data[t].length])) as Counts;

export class BackupService {
  private prepared = new WeakMap<Preview, Prepared>();
  private busy = false;
  constructor(
    private database: JerkLogDB = db,
    private clock = () => new Date(),
  ) {}
  private async snapshot(): Promise<Snapshot> {
    const data = Object.fromEntries(
      await Promise.all(
        backupTables.map(async (table) => [
          table,
          await this.database.table(table).toArray(),
        ]),
      ),
    ) as BackupData;
    const generation =
      (await this.database.privacyState.get('control'))?.generation ?? 0;
    return { data, generation };
  }
  private async read() {
    return operation(async () => {
      await this.database.open();
      return this.database.transaction('r', this.database.tables, () =>
        this.snapshot(),
      );
    });
  }
  async export(): Promise<string> {
    const snapshot = await this.read();
    const backup: Backup = {
      app: 'JerkLog',
      backupFormatVersion: 1,
      schemaVersion: 5,
      exportedAt: this.clock().toISOString(),
      data: snapshot.data,
    };
    const text = JSON.stringify(backup);
    if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES)
      throw new UserError('当前数据超过 5 MiB 备份上限，未生成文件。');
    // Do not produce a backup the same version cannot validate and restore.
    parseBackup(text);
    return text;
  }
  async previewRestore(input: Backup): Promise<Preview> {
    const backup = parseBackup(JSON.stringify(validateBackup(input)));
    const current = await this.read();
    const preview: Preview = {
      kind: 'restore',
      current: counts(current.data),
      incoming: counts(backup.data),
      exportedAt: backup.exportedAt,
    };
    this.prepared.set(preview, { baseline: canonical(current), backup });
    return preview;
  }
  async previewClear(): Promise<Preview> {
    const current = await this.read();
    const preview: Preview = { kind: 'clear', current: counts(current.data) };
    this.prepared.set(preview, { baseline: canonical(current) });
    return preview;
  }
  cancel(preview: Preview) {
    this.prepared.delete(preview);
  }
  async commit(preview: Preview, confirmation: string): Promise<void> {
    return operation(async () => {
      const expected = preview.kind === 'restore' ? 'RESTORE' : 'DELETE';
      if (confirmation !== expected)
        throw new UserError('请输入正确的确认词。');
      const prepared = this.prepared.get(preview);
      if (!prepared || this.busy)
        throw new UserError('操作已失效或正在处理，请重新预览。');
      this.prepared.delete(preview);
      this.busy = true;
      try {
        await this.database.open();
        await this.database.transaction(
          'rw',
          this.database.tables,
          async () => {
            const current = await this.snapshot();
            if (
              canonical(current) !== prepared.baseline ||
              current.generation !== this.database.generation
            )
              throw new UserError(
                '预览后本地数据已变化，请取消并重新预览；现有数据未被覆盖。',
              );
            if (!Number.isSafeInteger(current.generation + 1))
              throw new UserError('无法安全完成操作，现有数据未改变。');
            for (const table of backupTables) {
              await this.database.table(table).clear();
              const rows = prepared.backup?.data[table];
              if (rows?.length) await this.database.table(table).bulkAdd(rows);
            }
            await this.database.privacyState.put({
              id: 'control',
              generation: current.generation + 1,
            });
          },
        );
        // Instance generation deliberately stays old: all stale forms must reload.
      } finally {
        this.busy = false;
      }
    });
  }
}
export const backups = new BackupService();
