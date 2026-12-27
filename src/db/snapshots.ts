import { dayKey } from '../domain/stats';
import { exportBackup, importBackup, validateBackup, type Backup } from './backup';
import { db as defaultDb, type MfhDB } from './db';
import type { Snapshot, Track } from './schema';

/**
 * Copias automáticas dentro del propio dispositivo. Sirven para deshacer un error; no protegen
 * de perder el móvil ni de borrar la app: para eso hay que exportar. Hay dos clases:
 *  - Diarias: una por día con cambios. Sin los recorridos de cardio, que ocupan mucho.
 *  - De seguridad ("antes-de-…"): el estado completo, con recorridos y entreno en curso, justo
 *    antes de importar o recuperar. Cada una es una fila nueva: nunca se sobrescriben.
 */
export const KEEP = 7;
export const KEEP_SAFETY = 5;

export type SafetyReason = 'importar' | 'restaurar';
const SAFETY = 'antes-de-';
export const safetyReason = (id: string): SafetyReason | undefined =>
  id.startsWith(SAFETY) ? (id.startsWith(`${SAFETY}importar`) ? 'importar' : 'restaurar') : undefined;

async function collect(db: MfhDB, now: Date, full: boolean) {
  const { exportedAt: _at, tracks, ...backup } = await exportBackup(db, now);
  const done = backup.workouts.filter((w) => w.status === 'done');
  const workouts = full ? backup.workouts : done;
  return {
    data: JSON.stringify({ ...backup, workouts, ...(full ? { tracks } : {}) }),
    workouts: done.length,
    routines: backup.routines.length,
    empty: workouts.length + backup.routines.length + (backup.activities?.length ?? 0) + (backup.measurements?.length ?? 0) === 0,
  };
}

/** De la más reciente a la más antigua. */
const rows = async (db: MfhDB, safety: boolean): Promise<Snapshot[]> =>
  (await db.snapshots.orderBy('createdAt').reverse().toArray()).filter((s) => (safetyReason(s.id) !== undefined) === safety);

const prune = async (db: MfhDB, safety: boolean, keep: number): Promise<void> =>
  db.snapshots.bulkDelete((await rows(db, safety)).slice(keep).map((s) => s.id));

/**
 * Guarda la copia de hoy si hay datos y han cambiado desde la última diaria.
 * `overwrite`: actualiza la de hoy si ya existe (tras terminar un entreno).
 */
export async function takeSnapshot(opts: { overwrite?: boolean; now?: Date; db?: MfhDB } = {}): Promise<boolean> {
  const { overwrite = false, now = new Date(), db = defaultDb } = opts;
  const id = dayKey(now);
  if (!overwrite && (await db.snapshots.get(id))) return false;
  const { empty, ...current } = await collect(db, now, false);
  if (empty || (await rows(db, false))[0]?.data === current.data) return false;
  await db.snapshots.put({ id, createdAt: now.toISOString(), ...current });
  await prune(db, false, KEEP);
  return true;
}

/** Guarda todo lo que hay ahora, antes de sobrescribirlo. Si falla, lanza: no se debe seguir. */
export async function takeSafetyCopy(reason: SafetyReason, now = new Date(), db: MfhDB = defaultDb): Promise<void> {
  const { empty, ...current } = await collect(db, now, true);
  if (empty) return;
  // Si ya hay una igual se renueva, para que ir y volver entre copias no expulse a las demás.
  const twin = (await rows(db, true)).find((s) => s.data === current.data);
  const id = twin?.id ?? `${SAFETY}${reason}-${now.toISOString()}`;
  await db.snapshots.put({ id, createdAt: now.toISOString(), ...current });
  await prune(db, true, KEEP_SAFETY);
}

/** De la más reciente a la más antigua, sin el contenido. */
export const listSnapshots = async (db: MfhDB = defaultDb): Promise<Omit<Snapshot, 'data'>[]> =>
  (await db.snapshots.orderBy('createdAt').reverse().toArray()).map(({ data: _data, ...s }) => s);

/** Deja los datos como estaban en la copia. Antes guarda el estado actual, por si hay que volver. */
export async function restoreSnapshot(id: string, now = new Date(), db: MfhDB = defaultDb): Promise<void> {
  const snapshot = await db.snapshots.get(id);
  if (!snapshot) throw new Error('Esa copia ya no existe.');
  const backup: Backup = validateBackup({ ...JSON.parse(snapshot.data), exportedAt: snapshot.createdAt });
  const lastBackupAt = await db.settings.get('lastBackupAt');
  await takeSafetyCopy('restaurar', now, db);
  // Las copias diarias no llevan recorridos: se conservan los del móvil y se buscan los que
  // falten en las copias de seguridad.
  const tracks = new Map<string, Track>();
  const wanted = new Set((backup.activities ?? []).map((a) => a.id));
  for (const s of await rows(db, true)) {
    for (const t of validateBackup(JSON.parse(s.data)).tracks ?? []) if (wanted.has(t.id)) tracks.set(t.id, t);
  }
  for (const t of [...(await db.tracks.toArray()), ...(backup.tracks ?? [])]) tracks.set(t.id, t);
  await importBackup(db, { ...backup, tracks: [...tracks.values()] }, 'replace');
  if (lastBackupAt) await db.settings.put(lastBackupAt);
}
