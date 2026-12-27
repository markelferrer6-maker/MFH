import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { folderOf, MAIN_GROUPS, movementOf, MOVEMENTS } from '../../src/data/movements';
import { validateBackup } from '../../src/db/backup';
import type { Exercise, Workout } from '../../src/db/schema';
import {
  alternatives,
  AVOIDABLE,
  buildProgram,
  candidates,
  DAY_OPTIONS,
  estimateMinutes,
  GOALS,
  MINUTE_OPTIONS,
  startingPoint,
  toRoutines,
  weeklyDays,
  withExercise,
  type Goal,
  type ProgramInput,
} from '../../src/domain/program';
import { buildWorkoutFromRoutine } from '../../src/domain/workout';
import { CATALOG, catalogNotInLibrary } from '../../src/lib/catalog';

const input = (o: Partial<ProgramInput> = {}): ProgramInput => ({ goal: 'health', days: 3, minutes: 45, focus: [], avoid: [], gear: 'both', ...o });
const GOAL_IDS = Object.keys(GOALS) as Goal[];
const lib: Exercise[] = [
  { id: 'banca', name: 'Bench', muscle: 'Pecho', type: 'weight_reps', hevyTemplateId: '79D0BB3A' },
  { id: 'dominadas', name: 'Pull Up', muscle: 'Dorsales', type: 'reps', hevyTemplateId: '1B2B1E7C' },
  { id: 'mio', name: 'Inventado', muscle: 'Pecho', type: 'weight_reps' },
];
const session = (exerciseId: string, weightKg: number | undefined, reps: number, day = 1): Workout => ({
  id: `${exerciseId}${day}`,
  name: 'x',
  startedAt: `2026-12-${String(day).padStart(2, '0')}T18:00:00.000Z`,
  status: 'done',
  exercises: [{ exerciseId, restSeconds: 60, sets: [1, 2, 3].map(() => ({ type: 'normal', done: true, weightKg, reps })) }],
});
let n = 0;
const newId = () => `n${n++}`;

describe('tabla de movimientos', () => {
  it('conoce todos los ejercicios del catálogo y todas las carpetas existen', () => {
    const unknown = CATALOG.filter((c) => !movementOf({ catalogId: c.id })).map((c) => c.id);
    expect(unknown).toEqual([]);
    expect(Object.keys(MOVEMENTS).filter((f) => !existsSync(`public/ex/${f}/0.webp`))).toEqual([]);
  });
  it('los básicos no se duplican si ya vienen de Hevy con otro nombre', () => {
    const names = catalogNotInLibrary(lib).map((c) => c.id);
    expect(names).not.toContain('press-banca-barra');
    expect(names).not.toContain('dominadas');
    expect(names).toContain('prensa');
  });
});

describe('buildProgram', () => {
  const combos = GOAL_IDS.flatMap((goal) =>
    DAY_OPTIONS.flatMap((days) => MINUTE_OPTIONS.flatMap((minutes) => (['machine', 'free', 'both'] as const).map((gear) => input({ goal, days, minutes, gear })))),
  );
  it.each([['sin nada', [] as Exercise[]], ['con biblioteca', lib]])('todas las combinaciones son válidas (%s)', (_n, library) => {
    for (const i of combos) {
      const label = JSON.stringify(i);
      const program = buildProgram(i, library, []);
      expect(program, label).toHaveLength(i.days);
      const days = weeklyDays(program);
      for (const g of MAIN_GROUPS) expect(days.get(g) ?? 0, `${label} ${g}`).toBeGreaterThanOrEqual(2);
      for (const d of program) {
        expect(d.items.length, label).toBeGreaterThanOrEqual(4);
        expect(new Set(d.items.map((x) => x.exercise.id)).size, `${label} repetidos`).toBe(d.items.length);
        expect(new Set(d.items.map((x) => folderOf(x.exercise))).size, `${label} misma foto`).toBe(d.items.length);
        expect(estimateMinutes(d.items), label).toBeLessThanOrEqual(i.minutes + 1);
        for (const x of d.items) {
          expect(x.sets).toBeGreaterThanOrEqual(1);
          expect(x.repMax).toBeGreaterThanOrEqual(x.repMin);
        }
      }
    }
  });
  it('respeta lo que se quiere evitar, aunque sea todo', () => {
    for (const p of Object.keys(AVOIDABLE) as (keyof typeof AVOIDABLE)[]) {
      for (const days of DAY_OPTIONS) {
        const items = buildProgram(input({ avoid: [p], days, minutes: 90 }), [], []).flatMap((d) => d.items);
        expect(items.some((i) => i.pattern === p)).toBe(false);
      }
    }
    const none = buildProgram(input({ avoid: Object.keys(AVOIDABLE) as never }), [], []);
    expect(none.every((d) => d.items.length > 0)).toBe(true);
  });
  it('priorizar un grupo le da más series sin pasarse de tiempo', () => {
    const chest = (focus: ProgramInput['focus']) =>
      buildProgram(input({ goal: 'muscle', days: 4, minutes: 60, focus }), [], [])
        .flatMap((d) => d.items)
        .filter((i) => i.pattern === 'pushH' || i.pattern === 'fly')
        .reduce((s, i) => s + i.sets, 0);
    expect(chest(['Pecho'])).toBeGreaterThan(chest([]));
  });
  it('para ganar músculo con tiempo, pecho y espalda llegan a unas 10 series', () => {
    const items = buildProgram(input({ goal: 'muscle', days: 4, minutes: 90 }), [], []).flatMap((d) => d.items);
    const sets = (ps: string[]) => items.filter((i) => ps.includes(i.pattern)).reduce((s, i) => s + i.sets, 0);
    expect(sets(['pushH', 'fly'])).toBeGreaterThanOrEqual(10);
    expect(sets(['pullH', 'pullV'])).toBeGreaterThanOrEqual(10);
  });
  it('prefiere lo que ya se hace y solo propone lo difícil a quien lo hace', () => {
    const uses = (history: Workout[]) => buildProgram(input({ minutes: 90 }), lib, history).flatMap((d) => d.items.map((i) => i.exercise.id));
    expect(uses([])).not.toContain('dominadas');
    expect(uses([session('dominadas', undefined, 8), session('banca', 60, 8)])).toEqual(expect.arrayContaining(['dominadas', 'banca']));
  });
  it('perder grasa añade cardio al final', () => {
    const program = buildProgram(input({ goal: 'fat' }), [], []);
    for (const d of program) expect(d.items.at(-1)).toMatchObject({ pattern: 'cardio', durationSec: 600, sets: 1 });
  });
  it('las alternativas son del mismo movimiento y no están ya ese día', () => {
    const [day] = buildProgram(input({ days: 5, minutes: 90 }), [], []);
    const list = candidates([], []);
    day.items.forEach((item, k) => {
      for (const c of alternatives(list, day, k, 'both')) {
        expect(c.movement.pattern).toBe(item.pattern);
        expect(day.items.map((i) => i.exercise.id)).not.toContain(c.exercise.id);
      }
    });
    const plank = list.find((c) => c.exercise.catalogId === 'plancha')!;
    const crunch = list.find((c) => c.exercise.catalogId === 'crunch')!;
    const core = day.items[0];
    expect(withExercise(core, plank).durationSec).toBe(30);
    expect(withExercise(withExercise(core, plank), crunch).durationSec).toBeUndefined();
  });
});

describe('guardar un programa', () => {
  const history = [session('banca', 100, 5)];
  const program = buildProgram(input(), lib, history);
  const saved = toRoutines(program, { newId, order: 5, history, takenNames: ['Cuerpo completo A'], now: new Date('2026-12-10T10:00:00Z') });

  it('crea rutinas nuevas, sin ids provisionales ni nombres repetidos', () => {
    expect(saved.routines.map((r) => r.name)).toEqual(['Cuerpo completo A 2', 'Cuerpo completo B', 'Cuerpo completo C']);
    expect(saved.routines.map((r) => r.order)).toEqual([5, 6, 7]);
    const known = new Set([...lib, ...saved.exercises].map((e) => e.id));
    for (const r of saved.routines) for (const e of r.exercises) expect(known.has(e.exerciseId), e.exerciseId).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('catalog:');
    expect(new Set(saved.exercises.map((e) => e.catalogId)).size).toBe(saved.exercises.length);
  });
  it('sobrevive a una copia de seguridad', () => {
    const back = validateBackup(JSON.parse(JSON.stringify({ app: 'mfh', version: 1, exercises: [...lib, ...saved.exercises], routines: saved.routines, workouts: [] })));
    expect(back.routines).toEqual(saved.routines);
  });
  it('adapta el peso si se venía de otras repeticiones, y solo la primera vez', () => {
    expect(startingPoint(history, lib[0], 8, 12)).toEqual({ weightKg: 87.5, reps: 8 });
    expect(startingPoint([session('banca', 60, 10)], lib[0], 8, 12)).toBeUndefined();
    expect(startingPoint([], lib[0], 8, 12)).toBeUndefined();
    const routine = saved.routines.find((r) => r.exercises.some((e) => e.exerciseId === 'banca'))!;
    const exercises = new Map([...lib, ...saved.exercises].map((e) => [e.id, e]));
    const hint = (h: Workout[]) => {
      const w = buildWorkoutFromRoutine(routine, h, new Date(), { exercises, auto: true });
      return w.exercises.find((e) => e.exerciseId === 'banca')!.sets[0].hint;
    };
    expect(hint(history)).toEqual({ weightKg: 87.5, reps: 8 });
    expect(hint([...history, session('banca', 87.5, 9, 12)])).toEqual({ weightKg: 87.5, reps: 10 });
  });
});
