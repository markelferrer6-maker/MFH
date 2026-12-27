import { describe, expect, it } from 'vitest';
import type { PlannedSet, Routine, Workout, WorkoutExercise, WorkoutSet } from '../../src/db/schema';
import {
  buildSets,
  completeSet,
  finishWorkout,
  isComplete,
  mergeIntoRoutine,
  nextPending,
  setPosition,
  structureDiffers,
  syncSlots,
} from '../../src/domain/workout';

const set = (weightKg: number, reps: number, done = true, type: WorkoutSet['type'] = 'normal'): WorkoutSet => ({ type, weightKg, reps, done });
const plan = (weightKg: number, reps: number, type: PlannedSet['type'] = 'normal'): PlannedSet => ({ type, weightKg, reps });

describe('buildSets: calentamiento con calentamiento y trabajo con trabajo', () => {
  it('el calentamiento de la última vez no se cuela en la primera serie', () => {
    const out = buildSets([plan(60, 8), plan(60, 8)], [set(30, 10, true, 'warmup'), set(62.5, 8), set(62.5, 7)]);
    expect(out.map((s) => s.hint)).toEqual([{ weightKg: 62.5, reps: 8 }, { weightKg: 62.5, reps: 7 }]);
  });
  it('si hoy toca calentar y la última vez no se hizo, usa lo planificado', () => {
    const out = buildSets([plan(40, 10, 'warmup'), plan(60, 8)], [set(62.5, 8)]);
    expect(out[0]).toEqual({ type: 'warmup', done: false, hint: { weightKg: 40, reps: 10 } });
    expect(out[1].hint).toEqual({ weightKg: 62.5, reps: 8 });
  });
  it('sin plan repite la estructura de la última vez, y sin nada deja una serie vacía', () => {
    expect(buildSets([], [set(30, 10, true, 'warmup'), set(60, 8)]).map((s) => [s.type, s.hint?.weightKg])).toEqual([['warmup', 30], ['normal', 60]]);
    expect(buildSets([], [])).toEqual([{ type: 'normal', done: false }]);
  });
});

describe('completeSet', () => {
  const hinted = (weightKg: number, reps: number, extra: Partial<WorkoutSet> = {}): WorkoutSet => ({ type: 'normal', done: false, hint: { weightKg, reps }, ...extra });
  it('no marca una serie vacía ni a medias', () => {
    expect(completeSet([{ type: 'normal', done: false }], 0, 'weight_reps')).toBeUndefined();
    expect(completeSet([{ type: 'normal', done: false, weightKg: 60 }], 0, 'weight_reps')).toBeUndefined();
    expect(completeSet([], 0, 'reps')).toBeUndefined();
  });
  it('rellena con lo sugerido', () => {
    expect(completeSet([hinted(60, 8)], 0, 'weight_reps')![0]).toMatchObject({ done: true, weightKg: 60, reps: 8 });
  });
  it('un peso distinto pasa a las series siguientes que esperaban el mismo', () => {
    const out = completeSet([hinted(60, 8, { weightKg: 65 }), hinted(60, 7), hinted(50, 10), { ...hinted(60, 8), done: true }], 0, 'weight_reps')!;
    expect(out[1].hint).toEqual({ weightKg: 65, reps: 7 });
    expect(out[2].hint).toEqual({ weightKg: 50, reps: 10 });
    expect(out[3].hint).toEqual({ weightKg: 60, reps: 8 });
  });
  it('el peso del calentamiento no se propaga', () => {
    const out = completeSet([hinted(60, 8, { type: 'warmup', weightKg: 30 }), hinted(60, 8)], 0, 'weight_reps')!;
    expect(out[1].hint).toEqual({ weightKg: 60, reps: 8 });
  });
  it('en un ejercicio nuevo, la siguiente serie sugiere lo que se acaba de hacer', () => {
    const out = completeSet([{ type: 'normal', done: false, weightKg: 40, reps: 12 }, { type: 'normal', done: false }], 0, 'weight_reps')!;
    expect(out[1].hint).toEqual({ weightKg: 40, reps: 12 });
  });
  it('sabe qué necesita cada tipo de ejercicio', () => {
    expect(isComplete('weight_reps', { reps: 8 })).toBe(true); // sin lastre
    expect(isComplete('weight_reps', { weightKg: 60, reps: 0 })).toBe(false);
    expect(isComplete('duration', {})).toBe(false);
    expect(isComplete('duration', { durationSec: 30 })).toBe(true);
    expect(isComplete('distance_duration', { durationSec: 600 })).toBe(true);
    expect(isComplete('distance_duration', {})).toBe(false);
  });
});

const ex = (exerciseId: string, sets: WorkoutSet[], extra: Partial<WorkoutExercise> = {}): WorkoutExercise => ({ exerciseId, restSeconds: 90, sets, ...extra });
const active = (exercises: WorkoutExercise[]): Workout => ({ id: 'w', routineId: 'r', name: 'x', startedAt: '2026-12-01T10:00:00Z', status: 'active', exercises });

describe('nextPending', () => {
  const todo = (n: number, done = 0) => Array.from({ length: n }, (_, i) => set(1, 1, i < done));
  it('sigue por la serie siguiente del mismo ejercicio y luego por el próximo', () => {
    expect(nextPending(active([ex('a', todo(2, 1)), ex('b', todo(2))]), 0)).toEqual({ exerciseIndex: 0, setIndex: 1 });
    expect(nextPending(active([ex('a', todo(2, 2)), ex('b', todo(2))]), 0)).toEqual({ exerciseIndex: 1, setIndex: 0 });
  });
  it('alterna la superserie hasta acabarla', () => {
    const w = (a: number, b: number) => active([ex('a', todo(2, a), { supersetId: 0 }), ex('b', todo(3, b), { supersetId: 0 }), ex('c', todo(1))]);
    expect(nextPending(w(1, 0), 0)).toEqual({ exerciseIndex: 1, setIndex: 0 });
    expect(nextPending(w(1, 1), 1)).toEqual({ exerciseIndex: 0, setIndex: 1 });
    expect(nextPending(w(2, 2), 1)).toEqual({ exerciseIndex: 1, setIndex: 2 });
    expect(nextPending(w(2, 3), 1)).toEqual({ exerciseIndex: 2, setIndex: 0 });
  });
  it('al final vuelve a lo que se saltó, y sin nada pendiente no hay siguiente', () => {
    expect(nextPending(active([ex('a', todo(2)), ex('b', todo(1, 1))]), 1)).toEqual({ exerciseIndex: 0, setIndex: 0 });
    expect(nextPending(active([ex('a', todo(1, 1))]), 0)).toBeUndefined();
    expect(nextPending(active([]))).toBeUndefined();
  });
  it('numera las series sin contar el calentamiento', () => {
    const sets = [set(1, 1, false, 'warmup'), set(1, 1), set(1, 1)];
    expect([0, 1, 2].map((i) => setPosition(sets, i))).toEqual(['Calentamiento', 'Serie 1 de 2', 'Serie 2 de 2']);
    expect(setPosition([sets[0], sets[0]], 1)).toBe('Calentamiento 2 de 2');
  });
});

describe('mergeIntoRoutine', () => {
  const routine: Routine = {
    id: 'r', name: 'x', order: 0, updatedAt: '',
    exercises: [
      { exerciseId: 'a', restSeconds: 90, sets: [plan(60, 8), plan(60, 8), plan(60, 8)] },
      { exerciseId: 'b', restSeconds: 60, notes: 'Lento', sets: [plan(20, 10)] },
      { exerciseId: 'c', restSeconds: 60, sets: [plan(10, 12)] },
    ],
  };
  const todo = (e: Routine['exercises'][number]): WorkoutExercise => ({ ...e, sets: e.sets.map((s) => ({ ...s, done: false })) });
  const [a, b, c] = routine.exercises.map(todo);
  const doneA = ex('a', [set(65, 8), set(65, 7), { ...a.sets[2] }]);
  const ids = (r: Routine) => r.exercises.map((e) => e.exerciseId).join('');

  it('saltarse series o ejercicios no cambia la estructura de la rutina', () => {
    const merged = mergeIntoRoutine(routine, active([doneA, b, c]));
    expect(structureDiffers(routine, merged)).toBe(false);
    expect(merged.exercises[1]).toEqual(routine.exercises[1]);
    expect(merged.exercises[0].sets).toEqual([plan(65, 8), plan(65, 7), plan(60, 8)]);
  });
  it('guarda series y ejercicios añadidos si se han hecho', () => {
    const merged = mergeIntoRoutine(routine, active([ex('a', [...doneA.sets, set(65, 6), set(0, 0, false)]), b, c, ex('d', [set(5, 5)]), ex('e', [set(5, 5, false)])]));
    expect(ids(merged)).toBe('abcd');
    expect(merged.exercises[0].sets).toHaveLength(4);
    expect(structureDiffers(routine, merged)).toBe(true);
  });
  it('un ejercicio quitado sale; uno sustituido solo si el nuevo se ha hecho', () => {
    expect(ids(mergeIntoRoutine(routine, active([doneA, c])))).toBe('ac');
    expect(ids(mergeIntoRoutine(routine, active([doneA, ex('d', [set(5, 5)]), c])))).toBe('adc');
    const undone = mergeIntoRoutine(routine, active([doneA, ex('d', [set(5, 5, false)]), c]));
    expect(ids(undone)).toBe('abc');
    expect(undone.exercises[1]).toEqual(routine.exercises[1]);
  });
  it('un ejercicio nuevo intercalado antes de otro sin hacer no lo duplica ni lo borra', () => {
    expect(ids(mergeIntoRoutine(routine, active([ex('d', [set(5, 5)]), doneA, b, c])))).toBe('dabc');
  });
  it('respeta el nuevo orden', () => {
    expect(ids(mergeIntoRoutine(routine, active([c, doneA, b])))).toBe('cab');
  });
  it('syncSlots lleva a la rutina el descanso cambiado, y nada más', () => {
    const synced = syncSlots(routine, active([{ ...doneA, restSeconds: 150 }, b, c]));
    expect(synced.exercises[0]).toEqual({ ...routine.exercises[0], restSeconds: 150 });
    expect(syncSlots(routine, active([doneA, b, c]))).toBe(routine);
  });
});

describe('cerrar un entreno olvidado', () => {
  it('usa la hora indicada y no guarda la marca auxiliar', () => {
    const f = finishWorkout({ ...active([ex('a', [set(60, 8)])]), lastSetAt: '2026-12-01T11:00:00Z' }, new Date('2026-12-01T11:00:00Z'));
    expect(f.finishedAt).toBe('2026-12-01T11:00:00.000Z');
    expect(f).not.toHaveProperty('lastSetAt');
  });
});
