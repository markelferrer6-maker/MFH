import { describe, expect, it } from 'vitest';
import type { PlannedSet, Routine, Workout, WorkoutExercise, WorkoutSet } from '../../src/db/schema';
import {
  buildSets,
  buildWorkoutFromRoutine,
  carryWeights,
  completeSet,
  finishWorkout,
  isComplete,
  mergeIntoRoutine,
  nextPending,
  nextSet,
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

describe('corregir un peso corrige lo sugerido a partir de él', () => {
  const start = (): WorkoutSet[] => [80, 80, 80].map((weightKg) => ({ type: 'normal', done: false, hint: { weightKg, reps: 8 } }));
  const kg = (sets: WorkoutSet[]) => sets.map((s) => s.hint?.weightKg);
  const typo = completeSet(start().map((s, i) => (i === 0 ? { ...s, weightKg: 800 } : s)), 0, 'weight_reps')!;
  const edit = (sets: WorkoutSet[], i: number, change: Partial<WorkoutSet>) => carryWeights(sets.map((s, j) => (j === i ? { ...s, ...change } : s)));

  it('en la propia serie ya hecha, también tecla a tecla', () => {
    expect(kg(typo)).toEqual([80, 800, 800]);
    let sets = typo;
    for (const v of [undefined, 8, 82, 82.5]) sets = edit(sets, 0, { weightKg: v });
    expect(kg(sets)).toEqual([80, 82.5, 82.5]);
    expect(kg(edit(typo, 0, { weightKg: 80 }))).toEqual([80, 80, 80]);
  });
  it('al desmarcarla, corregirla y volver a marcarla', () => {
    const undone = edit(typo, 0, { done: false });
    expect(kg(undone)).toEqual([80, 80, 80]);
    expect(kg(completeSet(edit(undone, 0, { weightKg: 80 }), 0, 'weight_reps')!)).toEqual([80, 80, 80]);
  });
  it('en una serie añadida después y en un ejercicio sin historial', () => {
    expect(kg(edit([...typo, nextSet(typo)], 0, { weightKg: 80 }))).toEqual([80, 80, 80, 80]);
    const free = completeSet([{ type: 'normal', done: false, weightKg: 800, reps: 8 }], 0, 'weight_reps')!;
    const added = [...free, nextSet(free)];
    expect(kg(added)[1]).toBe(800);
    expect(kg(edit(added, 0, { weightKg: 80 }))[1]).toBe(80);
  });
  it('no toca lo que no depende de esa serie', () => {
    const sets = [...start(), { type: 'normal' as const, done: false, hint: { weightKg: 60, reps: 12 } }];
    expect(kg(edit(sets, 0, { done: true, weightKg: 85, reps: 8 }))).toEqual([80, 85, 85, 60]);
    expect(carryWeights(sets)).toBe(sets);
  });
});

describe('llevar el entreno a la rutina', () => {
  const routine: Routine = {
    id: 'r', name: 'x', order: 0, updatedAt: '',
    exercises: [
      { exerciseId: 'a', restSeconds: 90, sets: [plan(60, 8), plan(60, 8), plan(60, 8)] },
      { exerciseId: 'b', restSeconds: 60, notes: 'Lento', progression: null, sets: [plan(20, 10)] },
      { exerciseId: 'c', restSeconds: 60, sets: [plan(10, 12)] },
    ],
  };
  const begin = (r = routine) => buildWorkoutFromRoutine(r, []);
  const [a, b, c] = begin().exercises;
  const withItems = (exercises: WorkoutExercise[], r = routine): Workout => ({ ...begin(r), exercises });
  const mark = (e: WorkoutExercise, ...values: [number, number][]): WorkoutExercise => ({
    ...e,
    sets: e.sets.map((s, i) => (values[i] ? { ...s, done: true, weightKg: values[i][0], reps: values[i][1] } : s)),
  });
  const doneA = mark(a, [65, 8], [65, 7]);
  const swap = (old: WorkoutExercise, exerciseId: string, sets: WorkoutSet[]): WorkoutExercise => {
    const { slot, ...rest } = old;
    return { ...rest, exerciseId, sets, insteadOf: slot };
  };
  const ids = (r: Routine) => r.exercises.map((e) => e.exerciseId).join('');
  const merge = (items: WorkoutExercise[], r = routine) => mergeIntoRoutine(r, withItems(items, r));

  it('saltarse series o ejercicios no cambia la estructura de la rutina', () => {
    const merged = merge([doneA, b, c]);
    expect(structureDiffers(routine, merged)).toBe(false);
    expect(merged.exercises[1]).toEqual(routine.exercises[1]);
    expect(merged.exercises[0].sets).toEqual([plan(65, 8), plan(65, 7), plan(60, 8)]);
  });
  it('guarda series y ejercicios añadidos si se han hecho', () => {
    const merged = merge([{ ...doneA, sets: [...doneA.sets, set(65, 6), set(1, 1, false)] }, b, c, ex('d', [set(5, 5)]), ex('e', [set(5, 5, false)])]);
    expect(ids(merged)).toBe('abcd');
    expect(merged.exercises[0].sets).toHaveLength(4);
    expect(structureDiffers(routine, merged)).toBe(true);
  });
  it('el calentamiento generado y saltado no entra, y lo saltado del trabajo no sale', () => {
    const warm = [0, 1, 2].map((): WorkoutSet => ({ type: 'warmup', done: false, hint: { weightKg: 30, reps: 5 } }));
    const skipped = merge([{ ...mark(a, [80, 8], [80, 8], [80, 8]), sets: [...warm, ...mark(a, [80, 8], [80, 8], [80, 8]).sets] }, b, c]);
    expect(structureDiffers(routine, skipped)).toBe(false);
    const warmDone = warm.map((s) => ({ ...s, done: true, weightKg: 30, reps: 5 }));
    const partial = merge([{ ...a, sets: [...warmDone, ...mark(a, [80, 8]).sets] }, b, c]);
    expect(partial.exercises[0].sets.map((s) => `${s.type[0]}${s.weightKg}`)).toEqual(['w30', 'w30', 'w30', 'n80', 'n60', 'n60']);
  });
  it('borrar una serie no descoloca los valores de las saltadas', () => {
    const r: Routine = { ...routine, exercises: [{ exerciseId: 'a', restSeconds: 90, sets: [plan(40, 10, 'warmup'), plan(80, 8), plan(85, 6)] }] };
    const [item] = begin(r).exercises;
    const [, first, last] = item.sets;
    const merged = merge([{ ...item, sets: [{ ...first, done: true, weightKg: 82.5, reps: 8 }, last] }], r);
    expect(merged.exercises[0].sets).toEqual([plan(82.5, 8), plan(85, 6)]);
  });
  it('un ejercicio quitado sale; uno sustituido solo si el nuevo se ha hecho', () => {
    expect(ids(merge([doneA, c]))).toBe('ac');
    expect(ids(merge([doneA, swap(b, 'd', [set(5, 5)]), c]))).toBe('adc');
    const undone = merge([doneA, swap(b, 'd', [set(5, 5, false)]), c]);
    expect(ids(undone)).toBe('abc');
    expect(undone.exercises[1]).toEqual(routine.exercises[1]);
    // También si antes se ha cambiado el orden.
    expect(ids(merge([doneA, c, swap(b, 'd', [set(5, 5, false)])]))).toBe('acb');
  });
  it('respeta el nuevo orden y los ejercicios intercalados', () => {
    expect(ids(merge([c, doneA, b]))).toBe('cab');
    expect(ids(merge([ex('d', [set(5, 5)]), doneA, b, c]))).toBe('dabc');
  });
  it('quitar un ejercicio y volver a añadirlo, o cambiarlo y volver, conserva sus ajustes', () => {
    const auto = { repMin: 8, repMax: 10, increment: 2.5 };
    for (const again of [ex('b', [set(22, 10)], { progression: auto }), { ...swap(b, 'b', [set(22, 10)]), progression: auto }]) {
      const w = withItems([doneA, again, c]);
      expect(syncSlots(routine, w)).toBe(routine);
      const merged = mergeIntoRoutine(routine, w);
      expect(structureDiffers(routine, merged)).toBe(false);
      expect(merged.exercises[1]).toEqual({ ...routine.exercises[1], sets: [plan(22, 10)] });
    }
  });
  it('lleva el descanso cambiado hoy, sin pisar lo editado en la rutina mientras tanto', () => {
    const w = withItems([{ ...doneA, restSeconds: 150 }, b, c]);
    const synced = syncSlots(routine, w, new Date(0));
    expect(synced.exercises[0]).toEqual({ ...routine.exercises[0], restSeconds: 150 });
    expect(synced.updatedAt).not.toBe(routine.updatedAt); // así un borrador anterior deja de valer
    expect(syncSlots(routine, withItems([doneA, b, c]))).toBe(routine);
    const edited = { ...routine, exercises: routine.exercises.map((e) => ({ ...e, restSeconds: 180 })) };
    expect(syncSlots(edited, withItems([doneA, b, c]))).toBe(edited);
    expect(syncSlots(edited, w).exercises.map((e) => e.restSeconds)).toEqual([150, 180, 180]);
  });
  it('si la rutina se ha reestructurado durante el entreno, manda esa edición', () => {
    const edited = { ...routine, exercises: routine.exercises.slice(1) };
    expect(mergeIntoRoutine(edited, withItems([doneA, b, c, ex('d', [set(5, 5)])]))).toBe(edited);
  });
  it('al cerrar no queda ningún dato auxiliar', () => {
    const f = finishWorkout(withItems([completeSet(a.sets, 0, 'weight_reps') ? { ...a, sets: completeSet(a.sets, 0, 'weight_reps')! } : a, b]));
    expect(f).not.toHaveProperty('base');
    expect(f.exercises).toEqual([{ exerciseId: 'a', restSeconds: 90, sets: [set(60, 8)] }]);
  });
});

describe('cerrar un entreno olvidado', () => {
  it('usa la hora indicada y no guarda la marca auxiliar', () => {
    const f = finishWorkout({ ...active([ex('a', [set(60, 8)])]), lastSetAt: '2026-12-01T11:00:00Z' }, new Date('2026-12-01T11:00:00Z'));
    expect(f.finishedAt).toBe('2026-12-01T11:00:00.000Z');
    expect(f).not.toHaveProperty('lastSetAt');
  });
});
