import { exportBackup } from '../db/backup';
import { db, getSetting, setSetting } from '../db/db';
import type { Routine } from '../db/schema';
import { workoutsToCsv } from '../domain/csv';
import { dayKey } from '../domain/stats';
import { buildEmptyWorkout, buildWorkoutFromRoutine, rememberProgression } from '../domain/workout';
import { restTimer } from '../lib/restTimer';
import { navigate } from '../lib/router';
import { actionSheet } from '../ui/dialogs';

/** Empieza un entreno desde una rutina (o libre) y abre su pantalla. */
export async function startWorkout(routine?: Routine): Promise<void> {
  const active = await db.workouts.where('status').equals('active').first();
  if (active) {
    const choice = await actionSheet({
      title: `Ya hay un entreno en curso: ${active.name}`,
      actions: [
        { id: 'continue', label: 'Continuar el que está en curso' },
        { id: 'discard', label: 'Descartarlo y empezar uno nuevo', danger: true },
      ],
    });
    if (choice === 'continue') navigate('/workout');
    if (choice !== 'discard') return;
    await db.workouts.delete(active.id);
    restTimer.stop();
  }
  const history = await db.workouts.where('status').equals('done').toArray();
  if (routine) {
    const exercises = new Map((await db.exercises.toArray()).map((e) => [e.id, e]));
    const auto = await getSetting('autoProgression', true);
    const workout = buildWorkoutFromRoutine(routine, history, new Date(), { exercises, auto });
    await db.workouts.add(workout);
    // Fija en la rutina el rango de repeticiones que se acaba de resolver.
    const remembered = rememberProgression(routine, workout);
    if (remembered !== routine && (await db.routines.get(routine.id))) await db.routines.put(remembered);
  } else {
    await db.workouts.add(buildEmptyWorkout());
  }
  navigate('/workout');
}

/**
 * En el móvil abre la hoja de compartir (para "Guardar en Archivos"); si no se puede, descarga.
 * Devuelve false si el usuario cancela.
 */
async function shareFile(file: File, title: string): Promise<boolean> {
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false;
      throw e;
    }
    return true;
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** Todas las series en una tabla CSV. No sustituye a la copia: no se puede volver a importar. */
export async function exportCsv(): Promise<boolean> {
  const [workouts, exercises] = await Promise.all([db.workouts.toArray(), db.exercises.toArray()]);
  const csv = workoutsToCsv(workouts, new Map(exercises.map((e) => [e.id, e])));
  return shareFile(new File([csv], `fitness-series-${dayKey(new Date())}.csv`, { type: 'text/csv' }), 'Series de Fitness');
}

/** Exporta todos los datos a un archivo JSON. Devuelve false si el usuario cancela. */
export async function exportToFile(): Promise<boolean> {
  const now = new Date();
  const backup = await exportBackup(db, now);
  const name = `fitness-copia-${dayKey(now)}.json`;
  if (!(await shareFile(new File([JSON.stringify(backup)], name, { type: 'application/json' }), 'Copia de Fitness'))) return false;
  await setSetting('lastBackupAt', now.toISOString());
  return true;
}
