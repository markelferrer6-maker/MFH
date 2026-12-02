import { describe, expect, it } from 'vitest';
import type { SetValues, Workout, WorkoutSet } from '../../src/db/schema';
import { completeNextSet, pendingSet, setOrder, setPosition, undoLastSet } from '../../src/domain/workout';

const set = (extra: Partial<WorkoutSet> = {}): WorkoutSet => ({ type: 'normal', done: false, ...extra });
const fields = (): (keyof SetValues)[] => ['weightKg', 'reps'];

const workout = (exercises: Workout['exercises']): Workout => ({
  id: 'w',
  name: 'TIRÓN',
  startedAt: '2026-01-01T10:00:00Z',
  status: 'active',
  exercises,
});

describe('orden de las series', () => {
  it('ejercicio a ejercicio cuando no hay superseries', () => {
    const w = workout([
      { exerciseId: 'a', restSeconds: 90, sets: [set(), set()] },
      { exerciseId: 'b', restSeconds: 90, sets: [set()] },
    ]);
    expect(setOrder(w)).toEqual([
      { exerciseIndex: 0, setIndex: 0 },
      { exerciseIndex: 0, setIndex: 1 },
      { exerciseIndex: 1, setIndex: 0 },
    ]);
  });

  it('alterna dentro de una superserie, aunque tengan distinto número de series', () => {
    const w = workout([
      { exerciseId: 'a', restSeconds: 15, supersetId: 0, sets: [set(), set(), set()] },
      { exerciseId: 'b', restSeconds: 90, supersetId: 0, sets: [set(), set()] },
      { exerciseId: 'c', restSeconds: 60, sets: [set()] },
    ]);
    expect(setOrder(w).map((r) => `${r.exerciseIndex}.${r.setIndex}`)).toEqual(['0.0', '1.0', '0.1', '1.1', '0.2', '2.0']);
  });
});

describe('marcar y deshacer desde fuera de la app', () => {
  const base = workout([
    {
      exerciseId: 'a',
      restSeconds: 15,
      supersetId: 0,
      sets: [set({ type: 'warmup', hint: { weightKg: 40, reps: 10 } }), set({ hint: { weightKg: 70, reps: 8 } })],
    },
    { exerciseId: 'b', restSeconds: 90, supersetId: 0, sets: [set({ weightKg: 22.5, hint: { weightKg: 20, reps: 12 } })] },
  ]);

  it('marca la siguiente serie con su valor sugerido, sin pisar lo ya escrito', () => {
    const first = completeNextSet(base, fields)!;
    expect(first.ref).toEqual({ exerciseIndex: 0, setIndex: 0 });
    expect(first.workout.exercises[0].sets[0]).toMatchObject({ done: true, weightKg: 40, reps: 10 });
    const second = completeNextSet(first.workout, fields)!;
    expect(second.ref).toEqual({ exerciseIndex: 1, setIndex: 0 });
    expect(second.workout.exercises[1].sets[0]).toMatchObject({ done: true, weightKg: 22.5, reps: 12 });
    expect(pendingSet(second.workout)).toEqual({ exerciseIndex: 0, setIndex: 1 });
    expect(base.exercises[0].sets[0].done).toBe(false); // no modifica el original
  });

  it('no hace nada cuando no queda ninguna serie', () => {
    let w = base;
    for (let i = 0; i < 3; i++) w = completeNextSet(w, fields)!.workout;
    expect(pendingSet(w)).toBeUndefined();
    expect(completeNextSet(w, fields)).toBeUndefined();
  });

  it('deshace la última hecha y conserva sus valores', () => {
    const two = completeNextSet(completeNextSet(base, fields)!.workout, fields)!.workout;
    const undone = undoLastSet(two)!;
    expect(undone.ref).toEqual({ exerciseIndex: 1, setIndex: 0 });
    expect(undone.workout.exercises[1].sets[0]).toMatchObject({ done: false, weightKg: 22.5, reps: 12 });
    expect(undoLastSet(base)).toBeUndefined();
  });

  it('describe la posición de la serie', () => {
    expect(setPosition(base, { exerciseIndex: 0, setIndex: 0 })).toBe('Calentamiento 1 de 1');
    expect(setPosition(base, { exerciseIndex: 0, setIndex: 1 })).toBe('Serie 1 de 1');
  });
});

describe('controlador de la pantalla de bloqueo', async () => {
  const { MfhDB } = await import('../../src/db/db');
  const { describeWorkout, lockNext, lockPrevious } = await import('../../src/features/lockControls');
  const { restTimer } = await import('../../src/lib/restTimer');

  const exercise = { id: 'a', name: 'Jalón al Pecho (Cable)', muscle: 'Dorsales', type: 'weight_reps' as const };
  const fresh = async (name: string) => {
    const database = new MfhDB(name);
    await database.exercises.put(exercise);
    await database.workouts.put(
      workout([{ exerciseId: 'a', restSeconds: 90, sets: [set({ hint: { weightKg: 70, reps: 8 } }), set({ hint: { weightKg: 70, reps: 8 } })] }]),
    );
    return database;
  };

  it('describe la serie que toca y el descanso', async () => {
    const database = await fresh('lock-1');
    const w = (await database.workouts.get('w'))!;
    const exercises = new Map([[exercise.id, exercise]]);
    expect(describeWorkout(w, exercises, false)).toMatchObject({
      title: 'Jalón al Pecho (Cable)',
      subtitle: 'Serie 1 de 2 · 70 kg × 8',
      album: 'TIRÓN',
    });
    expect(describeWorkout(w, exercises, true).subtitle).toBe('Descanso · siguiente: serie 1 de 2');
  });

  it('⏭ marca la serie en la base de datos y arranca el descanso; ⏮ la deshace', async () => {
    const database = await fresh('lock-2');
    restTimer.stop();
    expect(await lockNext(database)).toBe(true);
    let w = (await database.workouts.get('w'))!;
    expect(w.exercises[0].sets[0]).toMatchObject({ done: true, weightKg: 70, reps: 8 });
    expect(w.exercises[0].sets[1].done).toBe(false);
    expect(restTimer.get()).toMatchObject({ total: 90, label: 'Jalón al Pecho (Cable)' });

    expect(await lockPrevious(database)).toBe(true);
    w = (await database.workouts.get('w'))!;
    expect(w.exercises[0].sets[0]).toMatchObject({ done: false, weightKg: 70, reps: 8 });
    expect(restTimer.get()).toBeNull();
    expect(await lockPrevious(database)).toBe(false);
  });

  it('no hace nada sin entreno en curso o sin series pendientes', async () => {
    const database = await fresh('lock-3');
    expect(await lockNext(database)).toBe(true);
    expect(await lockNext(database)).toBe(true);
    expect(await lockNext(database)).toBe(false);
    await database.workouts.clear();
    expect(await lockNext(database)).toBe(false);
    restTimer.stop();
  });

  it('con todas las series hechas lo indica', async () => {
    const database = await fresh('lock-4');
    await lockNext(database);
    await lockNext(database);
    const w = (await database.workouts.get('w'))!;
    expect(describeWorkout(w, new Map(), false).title).toBe('Todas las series hechas');
    restTimer.stop();
  });
});
