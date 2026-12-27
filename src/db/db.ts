import Dexie, { type EntityTable } from 'dexie';
import type { Activity, Exercise, Gear, Measurement, Routine, Setting, Snapshot, Track, Workout } from './schema';

export class MfhDB extends Dexie {
  exercises!: EntityTable<Exercise, 'id'>;
  routines!: EntityTable<Routine, 'id'>;
  workouts!: EntityTable<Workout, 'id'>;
  settings!: EntityTable<Setting, 'key'>;
  measurements!: EntityTable<Measurement, 'id'>;
  activities!: EntityTable<Activity, 'id'>;
  tracks!: EntityTable<Track, 'id'>;
  gear!: EntityTable<Gear, 'id'>;
  snapshots!: EntityTable<Snapshot, 'id'>;

  constructor(name = 'mfh') {
    super(name);
    this.version(1).stores({
      exercises: 'id, name',
      routines: 'id, order',
      workouts: 'id, status, startedAt, routineId',
      settings: 'key',
    });
    this.version(2).stores({ measurements: 'id, kind, date' });
    this.version(3).stores({ activities: 'id, startedAt, sport, gearId', tracks: 'id', gear: 'id' });
    // Los controles de la pantalla de bloqueo se retiraron: se borra el ajuste que dejaron guardado.
    this.version(4).upgrade((tx) => tx.table('settings').delete('lockScreen'));
    this.version(5).stores({ snapshots: 'id, createdAt' });
  }
}

export const db = new MfhDB();

export async function getSetting<T>(key: string, fallback: T, database: MfhDB = db): Promise<T> {
  const row = await database.settings.get(key);
  return row === undefined ? fallback : (row.value as T);
}

export async function setSetting(key: string, value: unknown, database: MfhDB = db): Promise<void> {
  await database.settings.put({ key, value });
}
