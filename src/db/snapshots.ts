import { dayKey } from '../domain/stats';
import { exportBackup, importBackup, validateBackup, type Backup } from './backup';
import { db as defaultDb, type MfhDB } from './db';
import type { Snapshot } from './schema';

/**
 * Copias automáticas dentro del propio dispositivo: una por día con cambios, las últimas 7.
 * Sirven para deshacer un error (borrar una rutina, importar encima...). No protegen de
 * perder el móvil ni de borrar la app: para eso hay que exportar.
 * No llevan los recorridos de cardio, que ocupan mucho y no cambian; al restaurar se
 * conservan los que siguen en el dispositivo.
 */
export const KEEP = 7;

async function collect(db: MfhDB, now: Date): Promise<{ data: string; workouts: number; routines: number; empty: boolean }> {
  const { exportedAt: _at, tracks: _tracks, ...backup } = await exportBackup(db, now);
  const workouts = backup.workouts.filter((w) => w.status === 'done');
  return {
    data: JSON.stringify({ ...backup, workouts }),
    workouts: workouts.length,
    routines: backup.routines.length,
    empty: workouts.length + backup.routines.length + (backup.activities?.length ?? 0) + (backup.measurements?.length ?? 0) === 0,
  };
}

/**
 * Guarda la copia de hoy si hay datos y han cambiado desde la última.
 * `overwrite`: actualiza la de hoy si ya existe (tras terminar un entreno).
 */
export async function takeSnapshot(opts: { overwrite?: boolean; id?: string; now?: Date; db?: MfhDB } = {}): Promise<boolean> {
  const { overwrite = false, now = new Date(), db = defaultDb } = opts;
  const id = opts.id ?? dayKey(now);
  if (!overwrite && (await db.snapshots.get(id))) return false;
  const { empty, ...current } = await collect(db, now);
  if (empty) return false;
  const last = await db.snapshots.orderBy('createdAt').last();
  if (last?.data === current.data) return false;
  await db.snapshots.put({ id, createdAt: now.toISOString(), ...current });
  await db.snapshots.bulkDelete((await db.snapshots.orderBy('createdAt').primaryKeys()).slice(0, -KEEP));
  return true;
}

/** De la más reciente a la más antigua. */
export const listSnapshots = (db: MfhDB = defaultDb): Promise<Snapshot[]> => db.snapshots.orderBy('createdAt').reverse().toArray();

/** Deja los datos como estaban en la copia. Antes guarda el estado actual, por si hay que volver. */
export async function restoreSnapshot(id: string, now = new Date(), db: MfhDB = defaultDb): Promise<void> {
  const snapshot = await db.snapshots.get(id);
  if (!snapshot) throw new Error('Esa copia ya no existe.');
  const backup: Backup = validateBackup({ ...JSON.parse(snapshot.data), exportedAt: snapshot.createdAt });
  const lastBackupAt = await db.settings.get('lastBackupAt');
  await takeSnapshot({ id: 'antes-de-restaurar', overwrite: true, now, db });
  const ids = new Set((backup.activities ?? []).map((a) => a.id));
  backup.tracks = (await db.tracks.toArray()).filter((t) => ids.has(t.id));
  await importBackup(db, backup, 'replace');
  if (lastBackupAt) await db.settings.put(lastBackupAt);
}
