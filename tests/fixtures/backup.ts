import type { Backup, BackupData } from '../../src/services/backup/format';
import { backupTables } from '../../src/services/backup/format';
const stamp = '2026-11-20T12:00:00.000Z';
export function syntheticBackup(): Backup {
  const data = Object.fromEntries(
    backupTables.map((t) => [t, []]),
  ) as unknown as BackupData;
  const dates = { createdAt: stamp, updatedAt: stamp };
  const version = { ...dates, revision: 0 };
  const habit = { id: 'h1', occurredAt: stamp, ...dates };
  const move = {
    id: 'move',
    exerciseId: 'e1',
    sets: 3,
    repsMin: 8,
    repsMax: 12,
  };
  const per100g = { kcal: 120, proteinG: null, carbsG: 20, fatG: 5 };
  const source = { kind: 'label', reference: '合成测试标签', revision: 'test' };
  data.habitEntries = [habit];
  data.habitState = [
    { id: 'control', lastQuickAt: 100, undo: { after: habit } },
  ];
  data.exercises = [
    {
      id: 'e1',
      name: '合成动作',
      muscleGroups: ['胸'],
      equipment: '其他',
      isCustom: true,
      ...version,
    },
  ];
  data.workoutPlans = [
    { id: 'p1', name: '合成计划', days: ['d1'], archived: false, ...version },
  ];
  data.planDays = [
    {
      id: 'd1',
      planId: 'p1',
      name: '训练日',
      kind: 'training',
      order: 0,
      exercises: [move],
      ...dates,
    },
  ];
  data.workoutSessions = [
    {
      id: 's1',
      planId: 'removed-plan',
      planName: '历史计划名',
      dayName: '历史日程名',
      startedAt: stamp,
      endedAt: stamp,
      status: 'completed',
      intervals: [{ startedAt: stamp, endedAt: stamp }],
      exercises: [
        { ...move, name: '历史动作名' },
        {
          ...move,
          id: 'deleted-snapshot',
          exerciseId: 'removed-exercise',
          name: '已删动作快照',
          sets: 0,
        },
      ],
      ...version,
    },
  ];
  data.workoutSets = [
    {
      id: 'set1',
      sessionId: 's1',
      exerciseId: 'e1',
      exerciseName: '历史动作名',
      reps: 10,
      mode: 'weighted',
      weightKg: 12.345,
      weightGrams: 12345,
      order: 0,
      completed: true,
      rpe: 7.5,
      notes: '合成备注',
      ...version,
    },
    {
      id: 'set2',
      sessionId: 's1',
      exerciseId: 'removed-exercise',
      exerciseName: '已删动作快照',
      reps: 8,
      mode: 'bodyweight',
      weightKg: null,
      weightGrams: null,
      order: 1,
      completed: true,
      rir: 2,
      ...version,
    },
  ];
  data.foods = [
    {
      id: 'f1',
      name: '合成食品',
      brand: '',
      state: 'cooked',
      per100g,
      source,
      servingGrams: 75,
      isBuiltIn: false,
      archived: true,
      ...version,
    },
  ];
  data.mealEntries = [
    {
      id: 'm1',
      foodId: 'removed-food',
      localDate: '2026-11-20',
      mealType: 'lunch',
      grams: 150,
      nutritionSnapshot: {
        foodName: '历史食品名',
        state: 'cooked',
        per100g,
        source,
      },
      ...version,
    },
  ];
  data.nutritionGoals = [
    {
      id: 'default',
      kcal: 2000,
      proteinG: null,
      carbsG: null,
      fatG: null,
      updatedAt: stamp,
      revision: 0,
    },
  ];
  data.nutritionPreferences = [
    {
      id: 'default',
      goal: 'balanced',
      diet: 'vegan',
      restrictions: ['soy'],
      otherRestrictions: '',
      dismissedDate: '2026-11-20',
      updatedAt: stamp,
      revision: 0,
    },
  ];
  data.settings = [
    {
      id: 'default',
      language: 'zh-CN',
      theme: 'light',
      humorMode: true,
      goal: 2,
    },
  ];
  data.trainingMeta = [
    { id: 'control', lastSetAt: 10, lastSetSignature: 'synthetic' },
  ];
  data.nutritionMeta = [
    { id: 'control', lastMealAt: 20, lastMealSignature: 'synthetic' },
  ];
  return {
    app: 'JerkLog',
    backupFormatVersion: 1,
    schemaVersion: 5,
    exportedAt: stamp,
    data,
  };
}
