import { db, getSetting, type MfhDB } from '../db/db';
import { TYPE_FIELDS, type Exercise, type Workout } from '../db/schema';
import { completeNextSet, pendingSet, setPosition, undoLastSet } from '../domain/workout';
import { imagesFor } from '../lib/exerciseImages';
import { setSummary } from '../lib/format';
import { lockScreen, type LockScreenInfo } from '../lib/lockScreen';
import { restTimer } from '../lib/restTimer';

/**
 * Une el entreno en curso con el reproductor de la pantalla de bloqueo.
 * Trabaja contra la base de datos, no contra una pantalla concreta, para que los botones
 * funcionen aunque la app esté en otra pantalla o en segundo plano.
 */

/** Evento que avisa a la pantalla del entreno de que el entreno cambió desde fuera de ella. */
export const WORKOUT_CHANGED = 'mfh:workout-changed';

const notify = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WORKOUT_CHANGED));
};

const activeWorkout = (database: MfhDB) => database.workouts.where('status').equals('active').first();

const exerciseMap = async (database: MfhDB) => new Map((await database.exercises.toArray()).map((e) => [e.id, e]));

/** Texto que se muestra para el estado actual del entreno. */
export function describeWorkout(
  workout: Workout,
  exercises: Map<string, Exercise>,
  resting: boolean,
): Omit<LockScreenInfo, 'artwork'> & { exercise?: Exercise } {
  const ref = pendingSet(workout);
  if (!ref) return { title: 'Todas las series hechas', subtitle: 'Desbloquea para terminar el entreno', album: workout.name };
  const slot = workout.exercises[ref.exerciseIndex];
  const exercise = exercises.get(slot.exerciseId);
  const set = slot.sets[ref.setIndex];
  const type = exercise?.type ?? 'weight_reps';
  // Lo ya escrito manda sobre la sugerencia, igual que al marcar la serie.
  const target = setSummary({ ...set.hint, ...set }, type);
  const position = setPosition(workout, ref);
  return {
    title: exercise?.name ?? 'Ejercicio',
    subtitle: resting ? `Descanso · siguiente: ${position.toLowerCase()}` : target === '—' ? position : `${position} · ${target}`,
    album: workout.name,
    exercise,
  };
}

/** Marca la siguiente serie pendiente, arranca su descanso y guarda. Devuelve si había algo que marcar. */
export async function lockNext(database: MfhDB = db): Promise<boolean> {
  const workout = await activeWorkout(database);
  if (!workout) return false;
  const exercises = await exerciseMap(database);
  const result = completeNextSet(workout, (id) => TYPE_FIELDS[exercises.get(id)?.type ?? 'weight_reps']);
  if (!result) return false;
  await database.workouts.put(result.workout);
  const slot = result.workout.exercises[result.ref.exerciseIndex];
  if (slot.restSeconds > 0) {
    const sound = await getSetting('sound', true, database);
    restTimer.start(slot.restSeconds, exercises.get(slot.exerciseId)?.name ?? '', sound);
  }
  notify();
  return true;
}

/** Desmarca la última serie hecha y cancela el descanso. */
export async function lockPrevious(database: MfhDB = db): Promise<boolean> {
  const workout = await activeWorkout(database);
  const result = workout ? undoLastSet(workout) : undefined;
  if (!result) return false;
  await database.workouts.put(result.workout);
  restTimer.stop();
  notify();
  return true;
}

let restEnd: number | undefined;

/** Refresca el reproductor con el estado actual. Sin entreno en curso, lo apaga. */
export async function syncLockScreen(database: MfhDB = db): Promise<void> {
  if (!lockScreen.isActive()) return;
  const workout = await activeWorkout(database);
  if (!workout) {
    lockScreen.deactivate();
    return;
  }
  const rest = restTimer.get();
  const resting = rest !== null && rest.endsAt > Date.now();
  const { exercise, ...info } = describeWorkout(workout, await exerciseMap(database), resting);
  const photo = imagesFor(exercise)?.start ?? `${import.meta.env.BASE_URL}icon-512.png`;
  lockScreen.show(
    { ...info, artwork: new URL(photo, window.location.href).href },
    {
      next: () => void lockNext(database).then(() => syncLockScreen(database)),
      previous: () => void lockPrevious(database).then(() => syncLockScreen(database)),
      toggle: () => {
        restTimer.stop();
        void syncLockScreen(database);
      },
    },
  );
  lockScreen.showRest(resting ? rest : null);
  // Al acabar el descanso el texto vuelve a la serie que toca.
  window.clearTimeout(restEnd);
  if (resting) restEnd = window.setTimeout(() => void syncLockScreen(database), rest.endsAt - Date.now() + 250);
}

let wired = false;

/** Mantiene el reproductor al día con el temporizador de descanso. Se llama una vez al arrancar la app. */
export function wireLockScreen(): void {
  if (wired) return;
  wired = true;
  restTimer.subscribe(() => void syncLockScreen());
}
