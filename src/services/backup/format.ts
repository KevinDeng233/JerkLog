import { UserError } from '../../lib/errors';
import { validDiaryDate } from '../../features/nutrition/date';

export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
export const MAX_BACKUP_ROWS = 50000;
export const backupTables = [
  'habitEntries',
  'habitState',
  'workoutPlans',
  'planDays',
  'exercises',
  'workoutSessions',
  'workoutSets',
  'foods',
  'mealEntries',
  'nutritionGoals',
  'nutritionPreferences',
  'settings',
  'trainingMeta',
  'nutritionMeta',
] as const;
export type BackupTable = (typeof backupTables)[number];
type Row = Record<string, unknown>;
export type BackupData = Record<BackupTable, Row[]>;
export interface Backup {
  app: 'JerkLog';
  backupFormatVersion: 1;
  schemaVersion: 5;
  exportedAt: string;
  data: BackupData;
}
type Check = (value: unknown) => void;
function invalid(): never {
  throw new UserError('备份结构或数据无效，未修改现有数据。');
}
function requireValue(ok: unknown): asserts ok {
  if (!ok) invalid();
}
function obj(value: unknown): Row {
  requireValue(
    value !== null && typeof value === 'object' && !Array.isArray(value),
  );
  return value as Row;
}
const str =
  (max = 120, empty = false): Check =>
  (value) =>
    requireValue(
      typeof value === 'string' &&
        value.length <= max &&
        (empty || value.trim().length > 0),
    );
const id: Check = (value) => {
  str(200)(value);
  requireValue(
    !['__proto__', 'prototype', 'constructor'].includes(value as string),
  );
};
const num =
  (min: number, max: number, integer = false, decimals?: number): Check =>
  (value) => {
    requireValue(
      typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= min &&
        value <= max,
    );
    if (integer) requireValue(Number.isSafeInteger(value));
    if (decimals !== undefined)
      requireValue(
        Math.abs(value * 10 ** decimals - Math.round(value * 10 ** decimals)) <
          0.00001,
      );
  };
const uint = num(0, Number.MAX_SAFE_INTEGER, true);
const bool: Check = (value) => requireValue(typeof value === 'boolean');
const one =
  (...values: unknown[]): Check =>
  (value) =>
    requireValue(values.includes(value));
const nullable =
  (check: Check): Check =>
  (value) => {
    if (value !== null) check(value);
  };
const iso: Check = (value) => {
  str(24)(value);
  const date = new Date(value as string);
  requireValue(
    Number.isFinite(date.getTime()) &&
      date.getUTCFullYear() >= 1 &&
      date.toISOString() === value,
  );
};
const day: Check = (value) =>
  requireValue(typeof value === 'string' && validDiaryDate(value));
const arr =
  (check: Check, max = 1000, unique = false): Check =>
  (value) => {
    requireValue(Array.isArray(value) && value.length <= max);
    value.forEach(check);
    if (unique)
      requireValue(
        new Set(value.map((v) => canonical(v))).size === value.length,
      );
  };
function shape(
  required: Record<string, Check>,
  optional: Record<string, Check> = {},
): Check {
  return (value) => {
    const row = obj(value);
    requireValue(
      Object.keys(row).every(
        (key) => Object.hasOwn(required, key) || Object.hasOwn(optional, key),
      ),
    );
    for (const [key, check] of Object.entries(required)) {
      requireValue(Object.hasOwn(row, key));
      check(row[key]);
    }
    for (const [key, check] of Object.entries(optional))
      if (Object.hasOwn(row, key)) check(row[key]);
  };
}
const stamp = { createdAt: iso, updatedAt: iso };
const versioned = { ...stamp, revision: uint };
const name = str();
const notes = str(1000, true);
const state = one('raw', 'cooked', 'unspecified');
const nutrients = ['kcal', 'proteinG', 'carbsG', 'fatG'] as const;
const nutrientFields = (maxKcal: number, maxG: number, decimals?: number) =>
  Object.fromEntries(
    nutrients.map((k) => [
      k,
      nullable(num(0, k === 'kcal' ? maxKcal : maxG, false, decimals)),
    ]),
  );
const nutrition = shape(nutrientFields(1000, 100));
const source = shape(
  { kind: one('usda', 'label', 'user') },
  {
    reference: str(500, true),
    revision: str(80, true),
    dataset: str(120),
    fdcId: num(1, 1e9, true),
    ndbNumber: num(1, 1e9, true),
    description: str(1000),
    verifiedAt: day,
    license: str(80),
  },
);
const planned = {
  id,
  exerciseId: id,
  sets: num(0, 100, true),
  repsMin: num(1, 10000, true),
  repsMax: num(1, 10000, true),
};
const plannedCheck =
  (snapshot = false): Check =>
  (value) => {
    shape({ ...planned, ...(snapshot ? { name } : {}) }, { notes })(value);
    const row = obj(value);
    requireValue((row.repsMax as number) >= (row.repsMin as number));
  };
const habit: Check = shape({ id, occurredAt: iso, ...stamp });
const snapshot: Check = shape(
  {
    foodName: name,
    state,
    per100g: nutrition,
    source,
  },
  { brand: str(120, true), servingGrams: num(0.001, 20000, false, 3) },
);
const food: Check = shape(
  {
    id,
    name,
    state,
    per100g: nutrition,
    source,
    isBuiltIn: bool,
    archived: bool,
    ...versioned,
  },
  {
    brand: str(120, true),
    servingGrams: num(0.001, 20000, false, 3),
    kcalPer100g: nullable(num(0, 1000)),
    proteinPer100g: nullable(num(0, 100)),
    carbsPer100g: nullable(num(0, 100)),
    fatPer100g: nullable(num(0, 100)),
    legacySource: nullable(str(1000, true)),
  },
);
const meal: Check = (value) => {
  shape(
    {
      id,
      localDate: str(80),
      mealType: one('breakfast', 'lunch', 'dinner', 'snack'),
      grams: num(0.001, 20000, false, 6),
      nutritionSnapshot: snapshot,
      ...versioned,
    },
    {
      foodId: id,
      foodName: name,
      date: str(80),
      legacySnapshot: shape({}, nutrientFields(1e8, 1e8)),
    },
  )(value);
  const row = obj(value);
  if (!validDiaryDate(row.localDate as string))
    requireValue(
      Object.hasOwn(row, 'legacySnapshot') &&
        (row.localDate === row.date || row.localDate === '未注明日期'),
    );
};
const session: Check = (value) => {
  shape(
    {
      id,
      startedAt: iso,
      status: one('active', 'paused', 'completed'),
      intervals: arr(shape({ startedAt: iso }, { endedAt: iso }), 10000),
      exercises: arr(plannedCheck(true), 10000),
      ...versioned,
    },
    { planId: id, planName: name, dayName: name, endedAt: iso, notes },
  )(value);
  const row = obj(value);
  requireValue((row.status === 'completed') === Object.hasOwn(row, 'endedAt'));
  if (row.endedAt)
    requireValue((row.endedAt as string) >= (row.startedAt as string));
  const intervals = row.intervals as Row[];
  let previous = row.startedAt as string;
  for (const [index, interval] of intervals.entries()) {
    requireValue((interval.startedAt as string) >= previous);
    if (interval.endedAt) {
      requireValue(
        (interval.endedAt as string) >= (interval.startedAt as string),
      );
      if (row.endedAt)
        requireValue((interval.endedAt as string) <= (row.endedAt as string));
      previous = interval.endedAt as string;
    } else
      requireValue(row.status === 'active' && index === intervals.length - 1);
  }
  const moves = row.exercises as Row[];
  requireValue(new Set(moves.map((m) => m.id)).size === moves.length);
};
const set: Check = (value) => {
  shape(
    {
      id,
      sessionId: id,
      exerciseId: id,
      exerciseName: name,
      reps: num(1, 10000, true),
      mode: one('weighted', 'bodyweight', 'loadless'),
      weightKg: nullable(num(0, 10000, false, 3)),
      weightGrams: nullable(num(0, 1e7, true)),
      order: uint,
      completed: bool,
      ...versioned,
    },
    { rpe: num(1, 10), rir: num(0, 10, true), notes },
  )(value);
  const row = obj(value);
  if (row.mode === 'weighted') {
    requireValue(
      row.weightKg !== null &&
        row.weightGrams !== null &&
        Math.abs(
          (row.weightKg as number) * 1000 - (row.weightGrams as number),
        ) < 0.00001,
    );
  } else requireValue(row.weightKg === null && row.weightGrams === null);
  requireValue(!(row.rpe !== undefined && row.rir !== undefined));
  if (row.rpe !== undefined)
    requireValue(Number.isInteger((row.rpe as number) * 2));
};
const checks: Record<BackupTable, Check> = {
  habitEntries: habit,
  habitState: shape(
    { id: one('control') },
    {
      lastQuickAt: num(0, 8.64e15),
      undo: (value) => {
        shape({}, { before: habit, after: habit })(value);
        const row = obj(value);
        requireValue(row.before || row.after);
        if (row.before && row.after)
          requireValue(obj(row.before).id === obj(row.after).id);
      },
    },
  ),
  exercises: shape(
    {
      id,
      name,
      muscleGroups: arr(str(60), 100),
      equipment: str(60),
      isCustom: bool,
      ...versioned,
    },
    { notes },
  ),
  workoutPlans: shape(
    { id, name, days: arr(id, 60, true), archived: bool, ...versioned },
    { goal: str(300, true) },
  ),
  planDays: shape({
    id,
    planId: id,
    name,
    kind: one('training', 'rest'),
    order: uint,
    exercises: arr(plannedCheck(), 100),
    ...stamp,
  }),
  workoutSessions: session,
  workoutSets: set,
  foods: food,
  mealEntries: meal,
  nutritionGoals: shape({
    id: one('default'),
    ...nutrientFields(15000, 2000, 3),
    updatedAt: iso,
    revision: uint,
  }),
  nutritionPreferences: shape(
    {
      id: one('default'),
      goal: one(null, 'balanced', 'muscle'),
      diet: one('omnivore', 'vegetarian', 'vegan'),
      restrictions: arr(
        one(
          'milk',
          'egg',
          'soy',
          'gluten',
          'peanut',
          'nuts',
          'fish',
          'shellfish',
        ),
        8,
        true,
      ),
      otherRestrictions: str(300, true),
      updatedAt: iso,
      revision: uint,
    },
    { dismissedDate: day },
  ),
  settings: shape(
    {
      id: one('default'),
      language: one('zh-CN'),
      theme: one('dark', 'light', 'system'),
      humorMode: bool,
    },
    { goal: num(0, 1e6) },
  ),
  trainingMeta: shape(
    { id: one('control') },
    {
      catalogVersion: one(1),
      lastCopyAt: num(0, 8.64e15),
      lastCopySource: id,
      lastSetAt: num(0, 8.64e15),
      lastSetSignature: str(5000, true),
    },
  ),
  nutritionMeta: shape(
    { id: one('control') },
    {
      catalogVersion: one(1),
      lastMealAt: num(0, 8.64e15),
      lastMealSignature: str(5000, true),
    },
  ),
};
// Canonicalize only bounded JSON; never assign untrusted keys to another object.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .filter((k) => (value as Row)[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonical((value as Row)[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
function safeTree(value: unknown, depth = 0) {
  requireValue(depth <= 14);
  if (typeof value === 'number') requireValue(Number.isFinite(value));
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      requireValue(!['__proto__', 'constructor', 'prototype'].includes(key));
      safeTree(child, depth + 1);
    }
  }
}
function references(data: BackupData) {
  const index = (table: BackupTable) =>
    new Map(data[table].map((row) => [row.id, row]));
  const plans = index('workoutPlans'),
    days = index('planDays'),
    exercises = index('exercises');
  const sessions = index('workoutSessions');
  for (const plan of plans.values()) {
    const list = plan.days as string[];
    for (const [order, id] of list.entries()) {
      const day = days.get(id);
      requireValue(day?.planId === plan.id && day?.order === order);
    }
  }
  for (const day of days.values()) {
    requireValue((plans.get(day.planId)?.days as unknown[])?.includes(day.id));
    const moves = day.exercises as Row[];
    requireValue(new Set(moves.map((m) => m.id)).size === moves.length);
    requireValue(day.kind !== 'rest' || moves.length === 0);
    requireValue(day.kind !== 'training' || moves.length > 0);
    for (const move of moves)
      requireValue(
        exercises.has(move.exerciseId) && (move.sets as number) >= 1,
      );
  }
  requireValue(
    data.workoutSessions.filter((s) => s.status !== 'completed').length <= 1,
  );
  for (const set of data.workoutSets) {
    const session = sessions.get(set.sessionId);
    requireValue(
      session &&
        (session.exercises as Row[]).some(
          (m) => m.exerciseId === set.exerciseId,
        ),
    );
  }
  // Deleted library foods/exercises/plans are valid historical soft references:
  // the complete food/session/set snapshots are authoritative.
}
export function validateBackup(value: unknown): Backup {
  safeTree(value);
  shape({
    app: one('JerkLog'),
    backupFormatVersion: one(1),
    schemaVersion: one(5),
    exportedAt: iso,
    data: shape(
      Object.fromEntries(
        backupTables.map((t) => [t, arr(checks[t], MAX_BACKUP_ROWS)]),
      ),
    ),
  })(value);
  const result = value as Backup;
  let count = 0;
  for (const table of backupTables) {
    const rows = result.data[table];
    count += rows.length;
    requireValue(new Set(rows.map((row) => row.id)).size === rows.length);
  }
  requireValue(count <= MAX_BACKUP_ROWS);
  references(result.data);
  return result;
}
export function parseBackup(text: string): Backup {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES)
    throw new UserError('备份超过 5 MiB 上限，未读取或修改现有数据。');
  try {
    return validateBackup(JSON.parse(text));
  } catch {
    invalid();
  }
}
export async function readBackupFile(
  file: Pick<File, 'size' | 'text'>,
): Promise<Backup> {
  if (
    !Number.isFinite(file.size) ||
    file.size < 1 ||
    file.size > MAX_BACKUP_BYTES
  )
    throw new UserError('请选择不超过 5 MiB 的 JSON 备份。');
  try {
    return parseBackup(await file.text());
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('无法读取备份文件，未修改现有数据。');
  }
}
