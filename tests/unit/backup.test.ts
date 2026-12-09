import Dexie from 'dexie';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { JerkLogDB } from '../../src/db/database';
import { saveTheme } from '../../src/db/preferences';
import { HabitRepository } from '../../src/features/habits/repository';
import { TrainingRepository } from '../../src/features/training/repository';
import { NutritionRepository } from '../../src/features/nutrition/repository';
import { BackupService } from '../../src/services/backup/service';
import {
  parseBackup,
  validateBackup,
  readBackupFile,
  backupTables,
  canonical,
  MAX_BACKUP_BYTES,
  type Backup,
} from '../../src/services/backup/format';
import { syntheticBackup } from '../fixtures/backup';

let database: JerkLogDB, service: BackupService;
const opened: JerkLogDB[] = [];
beforeEach(() => {
  database = new JerkLogDB('backup-' + crypto.randomUUID());
  service = new BackupService(
    database,
    () => new Date('2026-12-09T00:00:00.000Z'),
  );
});
afterEach(async () => {
  opened.splice(0).forEach((db) => db.close());
  await database.delete();
});
async function fill(backup = syntheticBackup()) {
  await database.transaction('rw', database.tables, async () => {
    for (const table of backupTables)
      await database.table(table).bulkAdd(backup.data[table]);
  });
}
async function entire() {
  return database.transaction('r', database.tables, async () =>
    canonical(
      await Promise.all(
        database.tables.map(async (t) => [t.name, await t.toArray()]),
      ),
    ),
  );
}
it('round-trips every business/control table, snapshots, nulls and soft-deleted sources exactly', async () => {
  await fill();
  const exported = await service.export();
  const input = parseBackup(exported);
  expect(canonical(input.data) === canonical(syntheticBackup().data)).toBe(
    true,
  );
  expect(input.backupFormatVersion).toBe(1);
  expect(input.schemaVersion).toBe(5);
  expect(Object.hasOwn(input.data, 'privacyState')).toBe(false);
  await new HabitRepository(
    database,
    () => new Date('2026-12-09T00:00:00.000Z'),
  ).add();
  const preview = await service.previewRestore(input);
  expect(preview.current.habitEntries).toBe(2);
  expect(preview.incoming?.habitEntries).toBe(1);
  await service.commit(preview, 'RESTORE');
  database.close();
  await database.open();
  const restored = parseBackup(await service.export());
  expect(canonical(restored.data) === canonical(input.data)).toBe(true);
  expect((await database.privacyState.get('control'))?.generation).toBe(1);
});
it('takes a coherent export while an atomic writer changes two related tables', async () => {
  await fill();
  const writer = database.write(
    [database.habitEntries, database.habitState],
    async () => {
      await database.habitEntries.delete('h1');
      await database.habitState.clear();
    },
  );
  const exported = service.export();
  await writer;
  const data = parseBackup(await exported).data;
  expect(data.habitEntries.length === data.habitState.length).toBe(true);
});
it('cancels restore and clear previews without writing any store', async () => {
  await fill();
  const before = await entire();
  for (const preview of [
    await service.previewRestore(syntheticBackup()),
    await service.previewClear(),
  ]) {
    service.cancel(preview);
    await expect(
      service.commit(preview, preview.kind === 'clear' ? 'DELETE' : 'RESTORE'),
    ).rejects.toThrow('失效');
    expect((await entire()) === before).toBe(true);
  }
});
it('requires the exact confirmation word and preserves a still-valid preview after a typo', async () => {
  await fill();
  const before = await entire();
  const preview = await service.previewClear();
  await expect(service.commit(preview, 'delete')).rejects.toThrow('确认词');
  expect((await entire()) === before).toBe(true);
  await service.commit(preview, 'DELETE');
  for (const table of backupTables)
    expect(await database.table(table).count()).toBe(0);
});
it('rejects duplicate commits and advances generation only once', async () => {
  await fill();
  const preview = await service.previewClear();
  const results = await Promise.allSettled([
    service.commit(preview, 'DELETE'),
    service.commit(preview, 'DELETE'),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
  expect((await database.privacyState.get('control'))?.generation).toBe(1);
});
it.each(['restore', 'clear'] as const)(
  'rolls back a mid-%s storage failure with every original store unchanged',
  async (kind) => {
    await fill();
    const before = await entire();
    const preview =
      kind === 'clear'
        ? await service.previewClear()
        : await service.previewRestore(syntheticBackup());
    database.privacyState.hook('creating', () => {
      throw new Error('synthetic');
    });
    await expect(
      service.commit(preview, kind === 'clear' ? 'DELETE' : 'RESTORE'),
    ).rejects.toThrow();
    expect((await entire()) === before).toBe(true);
  },
);
it.each(['restore', 'clear'] as const)(
  'refuses %s when another connection writes after preview',
  async (kind) => {
    await fill();
    const preview =
      kind === 'clear'
        ? await service.previewClear()
        : await service.previewRestore(syntheticBackup());
    const other = new JerkLogDB(database.name);
    opened.push(other);
    await new HabitRepository(other).add();
    const before = await entire();
    await expect(
      service.commit(preview, kind === 'clear' ? 'DELETE' : 'RESTORE'),
    ).rejects.toThrow('已变化');
    expect((await entire()) === before).toBe(true);
  },
);
it('serializes two destructive operations from separate connections', async () => {
  await fill();
  const other = new JerkLogDB(database.name);
  opened.push(other);
  const second = new BackupService(other);
  const a = await service.previewClear(),
    b = await second.previewRestore(syntheticBackup());
  const results = await Promise.allSettled([
    service.commit(a, 'DELETE'),
    second.commit(b, 'RESTORE'),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
  expect((await database.privacyState.get('control'))?.generation).toBe(1);
});
it('blocks stale Habits, Training, Nutrition and Settings writes after clear, then permits fresh use', async () => {
  await fill();
  const other = new JerkLogDB(database.name);
  opened.push(other);
  await other.open();
  await service.commit(await service.previewClear(), 'DELETE');
  const before = await entire();
  await expect(new HabitRepository(other).add()).rejects.toThrow('重新载入');
  await expect(new TrainingRepository(other).ensureCatalog()).rejects.toThrow(
    '重新载入',
  );
  await expect(new NutritionRepository(other).ensureCatalog()).rejects.toThrow(
    '重新载入',
  );
  await expect(saveTheme('light', other)).rejects.toThrow('重新载入');
  expect((await entire()) === before).toBe(true);
  other.close();
  await other.open();
  await new HabitRepository(other).add();
  await new TrainingRepository(other).ensureCatalog();
  await new NutritionRepository(other).ensureCatalog();
  await saveTheme('dark', other);
  expect(await other.habitEntries.count()).toBe(1);
  expect(await other.foods.count()).toBe(6);
  expect(await other.exercises.count()).toBe(13);
  expect(await other.workoutSets.count()).toBe(0);
  expect(await other.habitState.get('control')).toHaveProperty('undo');
});
it('blocks stale forms after restoration even when IDs and revisions match the old data', async () => {
  await fill();
  const other = new JerkLogDB(database.name);
  opened.push(other);
  await other.open();
  const meal = (await other.mealEntries.get('m1'))!;
  const plan = (await other.workoutPlans.get('p1'))!;
  const habit = (await other.habitEntries.get('h1'))!;
  await service.commit(
    await service.previewRestore(syntheticBackup()),
    'RESTORE',
  );
  const before = await entire();
  await expect(
    new NutritionRepository(other).editMeal(meal, {
      grams: 100,
      localDate: meal.localDate,
      mealType: meal.mealType,
    }),
  ).rejects.toThrow('重新载入');
  await expect(
    new TrainingRepository(other).archivePlan(plan, true),
  ).rejects.toThrow('重新载入');
  await expect(new HabitRepository(other).remove(habit)).rejects.toThrow(
    '重新载入',
  );
  expect((await entire()) === before).toBe(true);
});
it('detects a write queued behind a restore, so stale work cannot reappear', async () => {
  await fill();
  const other = new JerkLogDB(database.name);
  opened.push(other);
  await other.open();
  const preview = await service.previewClear();
  const clearing = service.commit(preview, 'DELETE');
  const stale = new HabitRepository(other).add();
  const results = await Promise.allSettled([clearing, stale]);
  // Whichever transaction acquires the lock first, a destructive conflict
  // or the stale generation rejects the other operation; no silent loss.
  expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
});
const cases: [string, (backup: Backup) => void][] = [
  [
    'wrong app',
    (b) => {
      (b as unknown as { app: string }).app = 'Other';
    },
  ],
  [
    'old format',
    (b) => {
      b.backupFormatVersion = 0 as 1;
    },
  ],
  [
    'future format',
    (b) => {
      b.backupFormatVersion = 2 as 1;
    },
  ],
  [
    'old schema',
    (b) => {
      b.schemaVersion = 4 as 5;
    },
  ],
  [
    'future schema',
    (b) => {
      b.schemaVersion = 6 as 5;
    },
  ],
  [
    'extra root field',
    (b) => {
      Object.assign(b, { unexpected: true });
    },
  ],
  [
    'extra table',
    (b) => {
      Object.assign(b.data, { unknown: [] });
    },
  ],
  [
    'missing table',
    (b) => {
      Reflect.deleteProperty(b.data, 'settings');
    },
  ],
  [
    'extra row field',
    (b) => {
      b.data.habitEntries[0].unexpected = true;
    },
  ],
  [
    'duplicate ID',
    (b) => {
      b.data.habitEntries.push({ ...b.data.habitEntries[0] });
    },
  ],
  [
    'bad date',
    (b) => {
      b.data.mealEntries[0].localDate = '2026-02-30';
    },
  ],
  [
    'bad timestamp',
    (b) => {
      b.data.habitEntries[0].occurredAt = 'not-a-date';
    },
  ],
  [
    'zero grams',
    (b) => {
      b.data.mealEntries[0].grams = 0;
    },
  ],
  [
    'negative nutrient',
    (b) => {
      (b.data.foods[0].per100g as Record<string, unknown>).kcal = -1;
    },
  ],
  [
    'overflow',
    (b) => {
      b.data.mealEntries[0].grams = Infinity;
    },
  ],
  [
    'excessive fractional grams',
    (b) => {
      b.data.mealEntries[0].grams = 0.1234567;
    },
  ],
  [
    'invalid enum',
    (b) => {
      b.data.settings[0].theme = 'bad';
    },
  ],
  [
    'orphan set',
    (b) => {
      b.data.workoutSets[0].sessionId = 'absent';
    },
  ],
  [
    'orphan day',
    (b) => {
      b.data.planDays[0].planId = 'absent';
    },
  ],
  [
    'broken plan order',
    (b) => {
      b.data.workoutPlans[0].days = [];
    },
  ],
  [
    'missing plan exercise',
    (b) => {
      b.data.exercises = [];
    },
  ],
  [
    'invalid weight conversion',
    (b) => {
      b.data.workoutSets[0].weightGrams = 9;
    },
  ],
  [
    'both RPE and RIR',
    (b) => {
      b.data.workoutSets[0].rir = 2;
    },
  ],
  [
    'bad session interval',
    (b) => {
      b.data.workoutSessions[0].intervals = [
        {
          startedAt: '2026-11-21T00:00:00.000Z',
          endedAt: '2026-11-20T00:00:00.000Z',
        },
      ];
    },
  ],
  [
    'malicious object key',
    (b) => {
      b.data.foods[0].source = JSON.parse(
        '{"kind":"user","__proto__":{"polluted":true}}',
      );
    },
  ],
];
it.each(cases)(
  'rejects %s without touching existing data',
  async (_name, mutate) => {
    await fill();
    const before = await entire();
    const input = syntheticBackup();
    mutate(input);
    await expect(service.previewRestore(input)).rejects.toThrow();
    expect((await entire()) === before).toBe(true);
  },
);
it('rejects malformed JSON, dangerous nested keys, over-deep input and excessive counts safely', () => {
  for (const text of [
    '{',
    'null',
    '[]',
    '{"constructor":{}}',
    '{"a":'.repeat(20) + '0' + '}'.repeat(20),
  ])
    expect(() => parseBackup(text)).toThrow();
  const input = syntheticBackup();
  input.data.habitEntries = Array.from({ length: 50001 }, (_, i) => ({
    ...input.data.habitEntries[0],
    id: String(i),
  }));
  expect(() => validateBackup(input)).toThrow();
  expect(Object.hasOwn({}, 'polluted')).toBe(false);
});
it('checks bytes before reading oversized files and handles read errors safely', async () => {
  let read = false;
  await expect(
    readBackupFile({
      size: MAX_BACKUP_BYTES + 1,
      text: async () => {
        read = true;
        return '';
      },
    }),
  ).rejects.toThrow('5 MiB');
  expect(read).toBe(false);
  await expect(
    readBackupFile({
      size: 1,
      text: async () => {
        throw new Error('PRIVATE_FILENAME');
      },
    }),
  ).rejects.toThrow('无法读取备份文件');
  expect(() => parseBackup(' '.repeat(MAX_BACKUP_BYTES + 1))).toThrow('5 MiB');
});
it('preserves migrated legacy nutrition and repairable local dates without rewriting snapshots', async () => {
  const input = syntheticBackup();
  Object.assign(input.data.foods[0], {
    kcalPer100g: 120,
    proteinPer100g: null,
    carbsPer100g: 20,
    fatPer100g: 5,
    legacySource: '旧标签',
  });
  Object.assign(input.data.mealEntries[0], {
    date: '未注明日期',
    localDate: '未注明日期',
    foodName: '旧名称',
    legacySnapshot: { kcal: 180, proteinG: null, carbsG: 30, fatG: 7.5 },
  });
  await fill(input);
  const exported = await service.export();
  await service.commit(
    await service.previewRestore(parseBackup(exported)),
    'RESTORE',
  );
  const stored = await database.mealEntries.get('m1');
  expect(canonical(stored) === canonical(input.data.mealEntries[0])).toBe(true);
});
it('upgrades a populated real v4 database to v5 without touching any old row', async () => {
  const name = 'privacy-upgrade-' + crypto.randomUUID();
  const legacy = new Dexie(name);
  // Actual v4 store/index definitions, without running application migration.
  legacy.version(4).stores({
    habitEntries: 'id,occurredAt,createdAt',
    habitState: 'id',
    workoutPlans: 'id,createdAt,updatedAt',
    planDays: 'id,planId,[planId+order]',
    exercises: 'id,name,equipment,*muscleGroups',
    workoutSessions: 'id,startedAt,endedAt,planId,status',
    workoutSets: 'id,sessionId,exerciseId,[sessionId+order]',
    foods: 'id,name,state',
    mealEntries:
      'id,date,localDate,mealType,foodId,createdAt,[localDate+mealType]',
    nutritionGoals: 'id',
    nutritionPreferences: 'id',
    settings: 'id',
    trainingMeta: 'id',
    nutritionMeta: 'id',
  });
  const input = syntheticBackup();
  for (const table of backupTables)
    await legacy.table(table).bulkAdd(input.data[table]);
  legacy.close();
  const upgraded = new JerkLogDB(name);
  try {
    await upgraded.open();
    expect(upgraded.verno).toBe(5);
    expect(await upgraded.privacyState.count()).toBe(0);
    for (const table of backupTables)
      expect(
        canonical(await upgraded.table(table).toArray()) ===
          canonical(input.data[table]),
      ).toBe(true);
  } finally {
    await upgraded.delete();
  }
});
