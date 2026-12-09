import { migrateNutrition } from './nutritionMigration';
import { migrateTraining } from './trainingMigration';
import Dexie, { type EntityTable, type Table } from 'dexie';
import { UserError } from '../lib/errors';
import { operation } from '../lib/operations';
import type {
  NutritionMeta,
  NutritionPreferences,
  PlanDay,
  TrainingMeta,
  HabitEntry,
  HabitState,
  WorkoutPlan,
  Exercise,
  WorkoutSession,
  WorkoutSet,
  Food,
  MealEntry,
  NutritionGoals,
  Settings,
} from './models';

// Append versions with .upgrade(transaction => ...) when changing persisted data.
// Never edit an already shipped schema or delete a database to migrate it.
export class JerkLogDB extends Dexie {
  privacyState!: EntityTable<{ id: 'control'; generation: number }, 'id'>;
  generation = 0;

  async write<T>(tables: Table[], action: () => Promise<T>): Promise<T> {
    return operation(async () => {
      await this.open();
      return this.transaction(
        'rw',
        [...tables, this.privacyState],
        async () => {
          const generation =
            (await this.privacyState.get('control'))?.generation ?? 0;
          if (generation !== this.generation)
            throw new UserError('数据已恢复或清除，请重新载入页面后继续。');
          return action();
        },
      );
    });
  }
  nutritionMeta!: EntityTable<NutritionMeta, 'id'>;
  nutritionPreferences!: EntityTable<NutritionPreferences, 'id'>;
  planDays!: EntityTable<PlanDay, 'id'>;
  trainingMeta!: EntityTable<TrainingMeta, 'id'>;
  habitState!: EntityTable<HabitState, 'id'>;
  habitEntries!: EntityTable<HabitEntry, 'id'>;
  workoutPlans!: EntityTable<WorkoutPlan, 'id'>;
  exercises!: EntityTable<Exercise, 'id'>;
  workoutSessions!: EntityTable<WorkoutSession, 'id'>;
  workoutSets!: EntityTable<WorkoutSet, 'id'>;
  foods!: EntityTable<Food, 'id'>;
  mealEntries!: EntityTable<MealEntry, 'id'>;
  nutritionGoals!: EntityTable<NutritionGoals, 'id'>;
  settings!: EntityTable<Settings, 'id'>;

  constructor(name = 'JerkLog') {
    super(name);
    this.version(1).stores({
      habitEntries: 'id, occurredAt',
      workoutPlans: 'id, createdAt',
      exercises: 'id, name',
      workoutSessions: 'id, startedAt, planId',
      workoutSets: 'id, sessionId, exerciseId',
      foods: 'id, name',
      mealEntries: 'id, date, foodId',
      nutritionGoals: 'id',
      settings: 'id',
    });
    this.version(2).stores({
      habitEntries: 'id, occurredAt, createdAt',
      habitState: 'id',
    });
    this.version(3)
      .stores({
        exercises: 'id, name, equipment, *muscleGroups',
        workoutPlans: 'id, createdAt, updatedAt',
        planDays: 'id, planId, [planId+order]',
        workoutSessions: 'id, startedAt, endedAt, planId, status',
        workoutSets: 'id, sessionId, exerciseId, [sessionId+order]',
        trainingMeta: 'id',
      })
      .upgrade(migrateTraining);
    this.version(4)
      .stores({
        foods: 'id,name,state',
        mealEntries:
          'id,date,localDate,mealType,foodId,createdAt,[localDate+mealType]',
        nutritionMeta: 'id',
        nutritionPreferences: 'id',
      })
      .upgrade(migrateNutrition);
    this.version(5).stores({ privacyState: 'id' });
    this.on(
      'ready',
      async () => {
        this.generation =
          (await this.privacyState.get('control'))?.generation ?? 0;
      },
      true,
    );
  }
}
export const db = new JerkLogDB();
export const defaultSettings: Settings = {
  id: 'default',
  language: 'zh-CN',
  theme: 'dark',
  humorMode: false,
};
