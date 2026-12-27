import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { folderOf, MAIN_GROUPS, movementOf, MOVEMENTS, PATTERN_GROUPS, type Group } from '../../src/data/movements';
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
  swapItem,
  toRoutines,
  WEEKDAYS,
  weeklyDays,
  withExercise,
  type Goal,
  type ProgramInput,
} from '../../src/domain/program';
import { coachTips } from '../../src/domain/coach';
import { applyProgression } from '../../src/domain/progression';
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
      for (const c of alternatives(list, day, k, { gear: 'both', avoid: [] })) {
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

describe('garantías con todo combinado', () => {
  const avoids = Object.keys(AVOIDABLE) as (keyof typeof AVOIDABLE)[];
  const subsets = Array.from({ length: 2 ** avoids.length }, (_, bits) => avoids.filter((_, i) => bits & (1 << i)));
  const sets = (program: ReturnType<typeof buildProgram>, g: Group) => program.flatMap((d) => d.items).filter((i) => PATTERN_GROUPS[i.pattern][0] === g).reduce((n, i) => n + i.sets, 0);

  it('evite lo que evite, cada grupo grande sale dos días y cabe en el tiempo', () => {
    for (const goal of GOAL_IDS) for (const days of DAY_OPTIONS) for (const minutes of [30, 45, 60]) for (const avoid of subsets) {
      const program = buildProgram(input({ goal, days, minutes, avoid }), [], []);
      const label = JSON.stringify({ goal, days, minutes, avoid });
      const week = weeklyDays(program);
      for (const g of MAIN_GROUPS) expect(week.get(g) ?? 0, `${label} ${g}`).toBeGreaterThanOrEqual(2);
      for (const d of program) expect(estimateMinutes(d.items), label).toBeLessThanOrEqual(minutes + 1);
    }
  });
  it('priorizar nunca quita, y casi siempre suma', () => {
    let more = 0;
    let total = 0;
    for (const goal of GOAL_IDS) for (const days of DAY_OPTIONS) for (const minutes of MINUTE_OPTIONS) {
      const plain = buildProgram(input({ goal, days, minutes }), [], []);
      for (const g of [...MAIN_GROUPS, 'Brazos', 'Abdominales'] as Group[]) {
        const program = buildProgram(input({ goal, days, minutes, focus: [g] }), [], []);
        const label = JSON.stringify({ goal, days, minutes, g });
        expect(sets(program, g), label).toBeGreaterThanOrEqual(sets(plain, g));
        for (const m of MAIN_GROUPS) expect(weeklyDays(program).get(m) ?? 0, `${label} ${m}`).toBeGreaterThanOrEqual(2);
        for (const d of program) expect(estimateMinutes(d.items), label).toBeLessThanOrEqual(minutes + 1);
        total++;
        if (sets(program, g) > sets(plain, g)) more++;
      }
    }
    expect(more / total).toBeGreaterThan(0.9);
  });
  it('un ejercicio repetido lleva siempre las mismas repeticiones, también al cambiarlo a mano', () => {
    const history = [session('remo', 60, 10)];
    const library = [...lib, { id: 'remo', name: 'Remo', muscle: 'Espalda alta', type: 'weight_reps' as const, catalogId: 'remo-polea' }];
    for (const days of DAY_OPTIONS) {
      let program = buildProgram(input({ goal: 'strength', days, minutes: 60 }), library, history);
      const row = candidates(library, history).find((c) => c.exercise.id === 'remo')!;
      const d = program.findIndex((x) => x.items.some((i) => i.pattern === 'pullH' && i.exercise.id !== 'remo'));
      if (d >= 0) program = swapItem(program, d, program[d].items.findIndex((i) => i.pattern === 'pullH'), row, { goal: 'strength', minutes: 60 });
      const ranges = new Set(program.flatMap((x) => x.items).filter((i) => i.exercise.id === 'remo').map((i) => `${i.repMin}-${i.repMax}`));
      expect(ranges.size, `${days} días`).toBe(1);
    }
  });
  it('siguiendo su propio programa al pie de la letra, el entrenador no lo critica', () => {
    const now = new Date(2026, 11, 27, 20);
    for (const goal of GOAL_IDS) for (const days of DAY_OPTIONS) for (const minutes of [45, 60, 75]) {
      const program = buildProgram(input({ goal, days, minutes }), [], []);
      const saved = toRoutines(program, { newId, order: 0, history: [], now: new Date(2026, 10, 1) });
      const workouts: Workout[] = [];
      for (let week = 0; week < 6; week++) {
        WEEKDAYS[days].forEach((weekday, i) => {
          const r = saved.routines[i];
          workouts.push({
            id: `${week}-${i}`, name: r.name, routineId: r.id, status: 'done',
            startedAt: new Date(2026, 10, 16 + week * 7 + weekday, 18).toISOString(),
            exercises: r.exercises.map((e) => ({ exerciseId: e.exerciseId, restSeconds: 60, progression: e.progression, sets: e.sets.map((s) => ({ ...s, done: true, weightKg: 40 + week * 2.5, reps: e.progression?.repMin ?? 10 + week })) })),
          });
        });
      }
      const tips = coachTips({ workouts, exercises: new Map(saved.exercises.map((e) => [e.id, e])), routines: saved.routines, activities: [], plan: null, today: { kind: 'none' }, goal, now });
      const bad = tips.filter((t) => ['volume', 'frequency', 'days'].includes(t.id) || /^(heavy|stall)/.test(t.id));
      expect(bad.map((t) => `${goal} ${days}d ${minutes}': ${t.title} ${t.why}`)).toEqual([]);
    }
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
    // Al tocar la progresión a mitad del entreno se conserva; una vez usada, ya no viaja.
    const w = buildWorkoutFromRoutine(routine, history, new Date(), { exercises, auto: true }).exercises.find((e) => e.exerciseId === 'banca')!;
    expect(applyProgression({ ...w, progression: { ...w.progression!, increment: 5 } }, 'weight_reps').sets[0].hint).toEqual({ weightKg: 87.5, reps: 8 });
    const later = buildWorkoutFromRoutine(routine, [...history, session('banca', 87.5, 9, 12)], new Date(), { exercises, auto: true });
    expect(later.exercises.find((e) => e.exerciseId === 'banca')!.progression).toEqual({ repMin: 8, repMax: 12, increment: 2.5 });
  });
});
