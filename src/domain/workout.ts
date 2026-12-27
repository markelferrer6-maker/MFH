import {
  TYPE_FIELDS,
  uid,
  type Exercise,
  type ExerciseType,
  type PlannedSet,
  type Progression,
  type Routine,
  type RoutineExercise,
  type SetValues,
  type Workout,
  type WorkoutExercise,
  type WorkoutSet,
} from '../db/schema';
import { defaultProgression, suggestNext } from './progression';

const VALUE_KEYS = ['weightKg', 'reps', 'durationSec', 'distanceM'] as const;

export function pickValues(s: SetValues): SetValues {
  const out: SetValues = {};
  for (const k of VALUE_KEYS) if (s[k] !== undefined) out[k] = s[k];
  return out;
}

export function hasValues(s: SetValues): boolean {
  return VALUE_KEYS.some((k) => s[k] !== undefined);
}

/**
 * Series hechas del ejercicio en el entreno terminado más reciente que lo incluye.
 * `before` limita la búsqueda a entrenos anteriores a esa fecha ISO.
 */
export function lastPerformance(workouts: Workout[], exerciseId: string, before?: string): WorkoutSet[] {
  let best: Workout | undefined;
  for (const w of workouts) {
    if (w.status !== 'done') continue;
    if (before !== undefined && w.startedAt >= before) continue;
    if (best && w.startedAt <= best.startedAt) continue;
    if (w.exercises.some((e) => e.exerciseId === exerciseId && e.sets.some((s) => s.done))) best = w;
  }
  if (!best) return [];
  return best.exercises.filter((e) => e.exerciseId === exerciseId).flatMap((e) => e.sets.filter((s) => s.done));
}

/**
 * Prepara las series de un ejercicio para un entreno nuevo.
 * Cada serie queda vacía, con la última vez como referencia (`prev`) y un valor
 * sugerido (`hint`): lo de la última vez o, si no hay, lo planificado en la rutina.
 * El calentamiento se compara con el calentamiento y el trabajo con el trabajo: si solo
 * un día hubo calentamiento, su peso no debe acabar sugerido en la primera serie buena.
 */
export function buildSets(
  planned: PlannedSet[],
  previous: WorkoutSet[],
  progress?: { type: ExerciseType; progression: Progression | null | undefined },
): WorkoutSet[] {
  const isWarmup = (s: PlannedSet) => s.type === 'warmup';
  const queues = { warmup: previous.filter(isWarmup), work: previous.filter((s) => !isWarmup(s)) };
  // Sin plan se repite la estructura de la última vez.
  const structure: PlannedSet[] = planned.length > 0 ? planned : previous.length > 0 ? previous : [{ type: 'normal' }];
  return structure.map((plan) => {
    const prev = queues[isWarmup(plan) ? 'warmup' : 'work'].shift();
    const set: WorkoutSet = { type: plan.type, done: false };
    if (prev) set.prev = { ...pickValues(prev), ...(prev.rpe !== undefined ? { rpe: prev.rpe } : {}) };
    const fromPrev =
      prev && hasValues(prev)
        ? progress?.progression && !isWarmup(plan)
          ? suggestNext(pickValues(prev), progress.progression, progress.type)
          : pickValues(prev)
        : undefined;
    const hint = fromPrev ?? pickValues(plan);
    if (hasValues(hint)) set.hint = hint;
    return set;
  });
}

export function buildExercise(
  slot: Pick<RoutineExercise, 'exerciseId' | 'notes' | 'restSeconds' | 'supersetId' | 'progression'>,
  planned: PlannedSet[],
  history: Workout[],
  /** Tipo del ejercicio y si se aplica la progresión automática. Sin esto no hay progresión. */
  opts?: { type: ExerciseType; auto: boolean },
): WorkoutExercise {
  const previous = lastPerformance(history, slot.exerciseId);
  let progression: Progression | null | undefined = slot.progression;
  if (opts && progression === undefined && opts.auto) progression = defaultProgression(opts.type, planned, previous);
  const ex: WorkoutExercise = {
    exerciseId: slot.exerciseId,
    restSeconds: slot.restSeconds,
    sets: buildSets(planned, previous, opts ? { type: opts.type, progression } : undefined),
  };
  if (progression !== undefined) ex.progression = progression;
  if (slot.notes) ex.notes = slot.notes;
  if (slot.supersetId !== undefined) ex.supersetId = slot.supersetId;
  return ex;
}

export function buildWorkoutFromRoutine(
  routine: Routine,
  history: Workout[],
  now = new Date(),
  /** Con la biblioteca de ejercicios se calculan los objetivos de progresión. */
  opts?: { exercises: Map<string, Exercise>; auto: boolean },
): Workout {
  return {
    id: uid(),
    routineId: routine.id,
    name: routine.name,
    startedAt: now.toISOString(),
    status: 'active',
    exercises: routine.exercises.map((re) => {
      const exercise = opts?.exercises.get(re.exerciseId);
      return buildExercise(re, re.sets, history, exercise ? { type: exercise.type, auto: opts!.auto } : undefined);
    }),
  };
}

export function buildEmptyWorkout(now = new Date()): Workout {
  return { id: uid(), name: 'Entreno libre', startedAt: now.toISOString(), status: 'active', exercises: [] };
}

/** Marca o desmarca una serie. Al marcarla, los campos vacíos se rellenan con el valor sugerido. */
export function toggleSet(set: WorkoutSet, fields: readonly (keyof SetValues)[]): WorkoutSet {
  if (set.done) return { ...set, done: false };
  const next: WorkoutSet = { ...set, done: true };
  for (const k of fields) {
    if (next[k] === undefined && set.hint?.[k] !== undefined) next[k] = set.hint[k];
  }
  return next;
}

/** ¿Tiene la serie lo mínimo para contar? El peso puede faltar (sin lastre); lo demás no. */
export function isComplete(type: ExerciseType, s: SetValues): boolean {
  switch (type) {
    case 'weight_reps':
    case 'reps':
      return (s.reps ?? 0) > 0;
    case 'duration':
      return (s.durationSec ?? 0) > 0;
    case 'distance_duration':
      return (s.distanceM ?? 0) > 0 || (s.durationSec ?? 0) > 0;
  }
}

/**
 * Marca como hecha una serie, con lo sugerido donde no se haya escrito nada.
 * Si se ha usado otro peso que el previsto, las series siguientes que esperaban ese mismo
 * peso pasan a sugerir el nuevo; las que no tenían nada sugerido, lo que se acaba de hacer.
 * Devuelve undefined si le faltan datos: no se guardan series vacías.
 */
export function completeSet(sets: WorkoutSet[], index: number, type: ExerciseType): WorkoutSet[] | undefined {
  const set = sets[index];
  if (!set) return undefined;
  const marked = toggleSet({ ...set, done: false }, TYPE_FIELDS[type]);
  if (!isComplete(type, marked)) return undefined;
  const expected = set.hint?.weightKg;
  return sets.map((s, j) => {
    if (j === index) return marked;
    if (j < index || s.done || marked.type === 'warmup' || s.type === 'warmup') return s;
    if (!s.hint) return { ...s, hint: pickValues(marked) };
    if (marked.weightKg !== undefined && marked.weightKg !== expected && s.hint.weightKg === expected) {
      return { ...s, hint: { ...s.hint, weightKg: marked.weightKg } };
    }
    return s;
  });
}

/** Serie nueva al final de un ejercicio: copia el tipo y sugiere los valores de la anterior. */
export function nextSet(sets: WorkoutSet[]): WorkoutSet {
  const last = sets[sets.length - 1];
  if (!last) return { type: 'normal', done: false };
  const hint = hasValues(last) ? pickValues(last) : last.hint;
  const set: WorkoutSet = { type: last.type === 'warmup' ? 'normal' : last.type, done: false };
  if (hint && hasValues(hint)) set.hint = hint;
  return set;
}

/**
 * Cierra un entreno: descarta las series sin hacer y los ejercicios que se quedan
 * sin series, y elimina los datos auxiliares (sugerencias y referencia anterior).
 */
export function finishWorkout(w: Workout, now = new Date()): Workout {
  const exercises = w.exercises
    .map((e) => ({
      ...e,
      sets: e.sets
        .filter((s) => s.done)
        .map((s) => {
          const { hint: _hint, prev: _prev, ...rest } = s;
          return rest;
        }),
    }))
    .filter((e) => e.sets.length > 0);
  const { lastSetAt: _lastSetAt, ...rest } = w;
  return { ...rest, status: 'done', finishedAt: w.finishedAt ?? now.toISOString(), exercises };
}

export function doneSetCount(w: Workout): number {
  return w.exercises.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
}

/** Devuelve la rutina con los ejercicios y series tal como se hicieron en el entreno. */
export function routineFromWorkout(routine: Routine, finished: Workout, now = new Date()): Routine {
  return {
    ...routine,
    updatedAt: now.toISOString(),
    exercises: finished.exercises.map((e) => {
      const re: RoutineExercise = {
        exerciseId: e.exerciseId,
        restSeconds: e.restSeconds,
        sets: e.sets.map((s) => ({ type: s.type, ...pickValues(s) })),
      };
      if (e.notes) re.notes = e.notes;
      if (e.supersetId !== undefined) re.supersetId = e.supersetId;
      if (e.progression !== undefined) re.progression = e.progression;
      return re;
    }),
  };
}

/**
 * Guarda en la rutina la progresión que se resolvió al empezar el entreno, para que el
 * rango de repeticiones quede fijo y no cambie cuando cambien las series planificadas.
 * Devuelve la misma rutina si no hay nada que guardar.
 */
export function rememberProgression(routine: Routine, workout: Workout): Routine {
  let changed = false;
  const exercises = routine.exercises.map((re, i) => {
    const we = workout.exercises[i];
    if (re.progression !== undefined || !we || we.exerciseId !== re.exerciseId || !we.progression) return re;
    changed = true;
    return { ...re, progression: we.progression };
  });
  return changed ? { ...routine, exercises } : routine;
}

/** Fecha del último entreno terminado de cada rutina. */
export function lastDoneByRoutine(workouts: Workout[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const w of workouts) {
    if (w.status !== 'done' || !w.routineId) continue;
    const cur = out.get(w.routineId);
    if (!cur || w.startedAt > cur) out.set(w.routineId, w.startedAt);
  }
  return out;
}

/**
 * Rutina sugerida: la que lleva más tiempo sin hacerse entre las que se han hecho
 * alguna vez en los `windowDays` días anteriores al último entreno. Así una rutina
 * abandonada no se sugiere eternamente, y tras un parón se retoma donde se dejó.
 */
export function suggestRoutine(
  routines: Routine[],
  workouts: Workout[],
  windowDays = 14,
): Routine | undefined {
  const last = lastDoneByRoutine(workouts);
  const latest = routines.map((r) => last.get(r.id) ?? '').reduce((a, b) => (a > b ? a : b), '');
  if (!latest) return undefined;
  const limit = new Date(Date.parse(latest) - windowDays * 86_400_000).toISOString();
  const candidates = routines.filter((r) => (last.get(r.id) ?? '') >= limit);
  return candidates.reduce((a, b) => (last.get(a.id)! <= last.get(b.id)! ? a : b));
}

/** Une o separa un ejercicio y el siguiente en una superserie. */
export function toggleSupersetWithNext<T extends { supersetId?: number }>(items: T[], index: number): T[] {
  const a = items[index];
  const b = items[index + 1];
  if (!a || !b) return items;
  const out = items.map((x) => ({ ...x }));
  if (a.supersetId !== undefined && a.supersetId === b.supersetId) {
    // Separar: el siguiente y los que le siguen en el grupo pasan a un grupo nuevo.
    const old = a.supersetId;
    const fresh = Math.max(-1, ...items.map((x) => x.supersetId ?? -1)) + 1;
    for (let i = index + 1; i < out.length && out[i].supersetId === old; i++) out[i].supersetId = fresh;
  } else {
    const id = a.supersetId ?? b.supersetId ?? Math.max(-1, ...items.map((x) => x.supersetId ?? -1)) + 1;
    const oldB = b.supersetId;
    out[index].supersetId = id;
    for (let i = index + 1; i < out.length; i++) {
      if (i === index + 1 || (oldB !== undefined && out[i].supersetId === oldB)) out[i].supersetId = id;
      else break;
    }
  }
  return normalizeSupersets(out);
}

/** Un grupo de un solo ejercicio no es una superserie: se le quita el número. */
export function normalizeSupersets<T extends { supersetId?: number }>(items: T[]): T[] {
  return items.map((x, i) => {
    if (x.supersetId === undefined) return x;
    const linked = items[i - 1]?.supersetId === x.supersetId || items[i + 1]?.supersetId === x.supersetId;
    if (linked) return x;
    const { supersetId: _drop, ...rest } = x;
    return rest as T;
  });
}

interface Structure {
  exercises: { exerciseId: string; supersetId?: number; sets: { type: PlannedSet['type'] }[] }[];
}

/** ¿Hay otros ejercicios, otro orden, otras superseries u otras series? No mira pesos ni repeticiones. */
export function structureDiffers(a: Structure, b: Structure): boolean {
  if (a.exercises.length !== b.exercises.length) return true;
  return a.exercises.some((x, i) => {
    const y = b.exercises[i];
    return (
      x.exerciseId !== y.exerciseId ||
      x.supersetId !== y.supersetId ||
      x.sets.length !== y.sets.length ||
      x.sets.some((s, j) => s.type !== y.sets[j].type)
    );
  });
}

/** Para cada ejercicio del entreno, su posición en la rutina (-1 si no estaba). Un ejercicio repetido se empareja por orden. */
function slotsInRoutine(routine: Routine, workout: Workout): number[] {
  const used = new Set<number>();
  return workout.exercises.map((e) => {
    const i = routine.exercises.findIndex((r, k) => !used.has(k) && r.exerciseId === e.exerciseId);
    if (i >= 0) used.add(i);
    return i;
  });
}

/**
 * Lleva a la rutina los ajustes hechos durante el entreno (descanso y progresión),
 * aunque no se guarde nada más. Devuelve la misma rutina si no cambia nada.
 */
export function syncSlots(routine: Routine, workout: Workout): Routine {
  const exercises = [...routine.exercises];
  let changed = false;
  slotsInRoutine(routine, workout).forEach((slot, i) => {
    if (slot < 0) return;
    const re = exercises[slot];
    const we = workout.exercises[i];
    const progression = we.progression === undefined ? re.progression : we.progression;
    if (re.restSeconds === we.restSeconds && JSON.stringify(progression) === JSON.stringify(re.progression)) return;
    changed = true;
    exercises[slot] = { ...re, restSeconds: we.restSeconds, ...(progression !== undefined ? { progression } : {}) };
  });
  return changed ? { ...routine, exercises } : routine;
}

/**
 * La rutina con los cambios de hoy: orden, ejercicios nuevos o quitados y series de más o de menos.
 * Lo que solo se ha saltado se conserva: un ejercicio sin series hechas queda como estaba, un
 * ejercicio nuevo que no se llegó a hacer no entra, y si sustituía a otro vuelve el original.
 * Hay que pasarle el entreno ANTES de cerrarlo, porque al cerrarlo se borra lo que no se hizo.
 */
export function mergeIntoRoutine(routine: Routine, workout: Workout, now = new Date()): Routine {
  const slots = slotsInRoutine(routine, workout);
  const missing = new Set(routine.exercises.map((_, i) => i).filter((i) => !slots.includes(i)));
  const exercises: RoutineExercise[] = [];
  let lastSlot = -1;
  workout.exercises.forEach((we, i) => {
    const slot = slots[i];
    const done = we.sets.some((s) => s.done);
    if (slot < 0 && !done) {
      const original = [...missing].find((k) => k > lastSlot);
      if (original !== undefined) {
        missing.delete(original);
        lastSlot = original;
        exercises.push(routine.exercises[original]);
      }
      return;
    }
    const original = slot >= 0 ? routine.exercises[slot] : undefined;
    if (slot >= 0) lastSlot = slot;
    else {
      // Un ejercicio nuevo hecho ocupa el sitio del que sustituye: ese ya no se restaura.
      const replaced = [...missing].find((k) => k > lastSlot);
      if (replaced !== undefined) {
        missing.delete(replaced);
        lastSlot = replaced;
      }
    }
    const { supersetId: _id, notes: _notes, ...base } = original ?? {
      exerciseId: we.exerciseId,
      restSeconds: we.restSeconds,
      sets: [],
    };
    const planned = original?.sets ?? [];
    const next: RoutineExercise = {
      ...base,
      restSeconds: we.restSeconds,
      sets: !done
        ? planned
        : we.sets.flatMap((s, j): PlannedSet[] => {
            if (s.done) return [{ type: s.type, ...pickValues(s) }];
            // Fila añadida que no se hizo: fuera. Fila de la rutina sin hacer: se queda.
            return j < planned.length ? [{ ...pickValues(planned[j]), type: s.type }] : [];
          }),
    };
    if (we.notes) next.notes = we.notes;
    if (we.supersetId !== undefined) next.supersetId = we.supersetId;
    if (we.progression !== undefined) next.progression = we.progression;
    exercises.push(next);
  });
  return { ...routine, updatedAt: now.toISOString(), exercises: normalizeSupersets(exercises) };
}

/* ---------- Qué serie toca ---------- */

export interface SetRef {
  exerciseIndex: number;
  setIndex: number;
}

/**
 * La siguiente serie sin hacer, empezando por el ejercicio `from`. En una superserie se
 * alternan los ejercicios: toca el que menos series lleva. Al llegar al final se vuelve a lo
 * que quedó pendiente antes. undefined si está todo hecho.
 */
export function nextPending(w: Workout, from = 0): SetRef | undefined {
  const groups: number[][] = [];
  w.exercises.forEach((e, i) => {
    const last = groups[groups.length - 1];
    if (last && e.supersetId !== undefined && w.exercises[last[0]].supersetId === e.supersetId) last.push(i);
    else groups.push([i]);
  });
  const start = Math.max(0, groups.findIndex((g) => g.includes(from)));
  for (const group of [...groups.slice(start), ...groups.slice(0, start)]) {
    const doneOf = (i: number) => w.exercises[i].sets.filter((s) => s.done).length;
    const open = group.filter((i) => w.exercises[i].sets.some((s) => !s.done));
    if (open.length === 0) continue;
    const exerciseIndex = open.reduce((a, b) => (doneOf(b) < doneOf(a) ? b : a));
    return { exerciseIndex, setIndex: w.exercises[exerciseIndex].sets.findIndex((s) => !s.done) };
  }
  return undefined;
}

/** "Serie 2 de 4", sin contar el calentamiento, o "Calentamiento 1 de 2". */
export function setPosition(sets: { type: PlannedSet['type'] }[], index: number): string {
  const warmup = sets[index]?.type === 'warmup';
  const same = (s: { type: PlannedSet['type'] }) => (s.type === 'warmup') === warmup;
  const total = sets.filter(same).length;
  if (warmup && total === 1) return 'Calentamiento';
  return `${warmup ? 'Calentamiento' : 'Serie'} ${sets.slice(0, index + 1).filter(same).length} de ${total}`;
}
