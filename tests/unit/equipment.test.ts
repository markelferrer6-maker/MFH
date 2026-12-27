import { describe, expect, it } from 'vitest';
import exerciseImages from '../../src/data/exerciseImages.json';
import { EQUIPMENT, fits, needsOf, NEEDS, usedEquipment, type Equipment } from '../../src/data/equipment';
import { folderOf, MAIN_GROUPS, movementOf, MOVEMENTS } from '../../src/data/movements';
import type { Exercise, Workout } from '../../src/db/schema';
import { validateBackup } from '../../src/db/backup';
import { currentPlace, normalizePlaces } from '../../src/domain/places';
import { alternatives, AVOIDABLE, buildProgram, candidates, DAY_OPTIONS, estimateMinutes, GOALS, swapItem, toRoutines, weeklyDays, type Goal, type ProgramInput } from '../../src/domain/program';
import { CATALOG, catalogNotInLibrary } from '../../src/lib/catalog';

const ALL = Object.keys(EQUIPMENT) as Equipment[];
const GOAL_IDS = Object.keys(GOALS) as Goal[];
const input = (o: Partial<ProgramInput>): ProgramInput => ({ goal: 'health', days: 3, minutes: 45, focus: [], avoid: [], gear: 'both', ...o });
const done = (exerciseId: string, day: number): Workout => ({
  id: `${exerciseId}${day}`,
  name: '',
  status: 'done',
  startedAt: `2026-12-${String(day).padStart(2, '0')}T18:00:00.000Z`,
  exercises: [{ exerciseId, restSeconds: 60, sets: [{ type: 'normal', done: true, weightKg: 60, reps: 8 }] }],
});
/** El local pequeño: barra, banco, dominadas, saco y alguna polea. */
const SMALL: [string, Equipment[]][] = [
  ['con soportes y polea', ['barbell', 'rack', 'bench', 'pullupBar', 'bag', 'cable']],
  ['sin soportes', ['barbell', 'bench', 'pullupBar', 'bag', 'latPulldown', 'lowRow']],
  ['sin polea', ['barbell', 'bench', 'pullupBar', 'bag']],
];

describe('tabla de equipo', () => {
  it('se sabe qué necesita cada ejercicio con movimiento conocido', () => {
    expect(Object.keys(MOVEMENTS).filter((f) => !NEEDS[f])).toEqual([]);
    expect(CATALOG.filter((c) => !needsOf({ name: c.name, catalogId: c.id })).map((c) => c.id)).toEqual([]);
    const unknown = Object.values(exerciseImages as Record<string, { id: string }>).filter((x) => !NEEDS[x.id]);
    expect(unknown).toEqual([]);
  });
  it('todo el equipo sirve para algo', () => {
    const useful = new Set(CATALOG.flatMap((c) => needsOf({ name: c.name, catalogId: c.id })!.flat()));
    expect(ALL.filter((x) => !useful.has(x))).toEqual([]);
  });
  it('hace falta todo, no solo una parte', () => {
    const bench = { name: 'Press', catalogId: 'press-banca-barra' };
    expect(fits(bench, new Set(['barbell', 'bench', 'rack']))).toBe(true);
    expect(fits(bench, new Set(['barbell', 'bench']))).toBe(false);
    expect(fits({ name: 'Flexiones', catalogId: 'flexiones' }, new Set())).toBe(true);
    expect(fits({ name: 'Inventado' }, new Set(ALL))).toBeUndefined();
    // Misma foto que el jalón de polea, pero es otra máquina.
    expect(fits({ name: 'Jalón', catalogId: 'jalon-iso' }, new Set(['latPulldown']))).toBe(false);
  });
  it('un banco inclinable vale de plano, pero no al revés', () => {
    const incline = { name: 'Press inclinado', hevyTemplateId: '50DFDFAB' };
    expect(fits(incline, new Set(['barbell', 'rack', 'bench']))).toBe(false);
    expect(fits(incline, new Set(['barbell', 'rack', 'inclineBench']))).toBe(true);
    expect(fits({ name: 'Press', catalogId: 'press-banca-barra' }, new Set(['barbell', 'rack', 'inclineBench']))).toBe(true);
  });
  it('de las plantillas de Hevy con foto orientativa se fía del nombre', () => {
    const needs = (hevyTemplateId: string, name: string) => needsOf({ hevyTemplateId, name });
    expect(needs('0EB695C9', 'Prensa Horizontal (Máquina)')).toEqual([['legPress']]);
    expect(needs('1DF4A847', 'Iso-Lateral Row (Machine)')).toEqual([['rowMachine']]);
    expect(needs('91FAFBA3', 'Remo en T (Máquina)')).toEqual([['tbarRow']]);
    expect(needs('D5D0354D', 'Elevación Lateral (Máquina)')).toEqual([['lateralMachine']]);
    expect(needs('5DA40761', 'Seated Calf Raise (Machine)')).toEqual([['seatedCalf']]);
    expect(needs('08590920', 'Elevación de Piernas en Paralelas')).toEqual([['dipBars']]);
    expect(needs('0EB695C9', 'Lo que sea')).toBeUndefined();
    // Y no esconden del catálogo la prensa de siempre.
    expect(catalogNotInLibrary([{ id: 'x', name: 'Otra', muscle: 'Cuádriceps', type: 'weight_reps', hevyTemplateId: '0EB695C9' }]).some((c) => c.id === 'prensa')).toBe(true);
  });
  it('saca del historial lo que se ha usado, y con eso se puede repetir todo', () => {
    const library: Exercise[] = CATALOG.map((c) => ({ id: c.id, name: c.name, muscle: c.muscle, type: c.type, catalogId: c.id }));
    const map = new Map(library.map((e) => [e.id, e]));
    const used = usedEquipment([done('press-banca-barra', 1), done('press-banca-barra', 2), done('curl-barra', 2), done('prensa', 3), done('flexiones', 4)], map);
    expect(Object.fromEntries(used)).toEqual({ barbell: 3, bench: 2, rack: 2, legPress: 1 });
    for (const e of library) expect(fits(e, new Set(usedEquipment([done(e.id, 1)], map).keys())), e.name).toBe(true);
    const planned = done('prensa', 5);
    planned.exercises[0].sets[0].done = false;
    expect(usedEquipment([planned], map).size).toBe(0);
  });
});

describe('sitios', () => {
  it('limpia lo guardado', () => {
    expect(normalizePlaces(undefined)).toEqual({ list: [], current: null });
    expect(normalizePlaces({ list: 'x', current: 3 })).toEqual({ list: [], current: null });
    const p = normalizePlaces({ list: [{ id: 'a', name: 'Casa', equipment: ['bench', 'bench', 'nave', 7, 'toString'] }, { id: 'a', name: 'Otra' }, null, { id: 'b', name: 'Vacío' }], current: 'z' });
    expect(p).toEqual({ list: [{ id: 'a', name: 'Casa', equipment: ['bench'] }, { id: 'b', name: 'Vacío', equipment: [] }], current: null });
    expect(currentPlace({ ...p, current: 'b' })?.name).toBe('Vacío');
  });
  it('viajan en la copia de seguridad', () => {
    const value = { list: [{ id: 'a', name: 'Local', equipment: ['bag'] }], current: 'a' };
    const copy = validateBackup(JSON.parse(JSON.stringify({ app: 'mfh', version: 1, exportedAt: '2026-12-01T00:00:00.000Z', exercises: [], routines: [], workouts: [], settings: [{ key: 'places', value }] })));
    expect(normalizePlaces(copy.settings.find((s) => s.key === 'places')?.value)).toEqual(value);
  });
});

describe('programas con el equipo de un sitio', () => {
  const check = (i: ProgramInput, label: string) => {
    const here = new Set(i.equipment);
    const program = buildProgram(i, [], []);
    const list = candidates([], [], i.equipment);
    for (const day of program) {
      const folders = day.items.map((x) => folderOf(x.exercise));
      expect(new Set(folders).size, `${label} repetidos`).toBe(folders.length);
      expect(estimateMinutes(day.items), `${label} minutos`).toBeLessThanOrEqual(i.minutes + 1);
      day.items.forEach((x, k) => {
        expect(fits(x.exercise, here), `${label} ${x.exercise.name}`).toBe(true);
        expect(i.avoid, `${label} ${x.exercise.name}`).not.toContain(x.pattern);
        expect(movementOf(x.exercise)!.pattern).toBe(x.pattern);
        for (const c of alternatives(list, day, k, i)) {
          expect(fits(c.exercise, here), `${label} alternativa ${c.exercise.name}`).toBe(true);
          if (x.pattern !== c.movement.pattern) expect(i.avoid, `${label} alternativa ${c.exercise.name}`).not.toContain(c.movement.pattern);
        }
      });
    }
    return program;
  };

  it('nunca propone nada que no haya, tenga lo que tenga el sitio', () => {
    // Generador fijo: siempre las mismas combinaciones.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const avoids = Object.keys(AVOIDABLE) as (keyof typeof AVOIDABLE)[];
    for (let n = 0; n < 150; n++) {
      const share = random();
      const equipment = ALL.filter(() => random() < share);
      const avoid = avoids.filter(() => random() < 0.15);
      for (const days of DAY_OPTIONS) {
        const i = input({ equipment, avoid, days, goal: GOAL_IDS[n % 4], minutes: [30, 45, 60, 75, 90][n % 5], cardio: n % 2 === 0, focus: n % 3 === 0 ? ['Espalda'] : [], gear: n % 7 === 0 ? 'machine' : 'both' });
        check(i, JSON.stringify(i));
      }
    }
  });
  it('con todo el equipo sale lo mismo que en un gimnasio completo', () => {
    for (const days of DAY_OPTIONS) {
      const names = (p: ReturnType<typeof buildProgram>) => p.map((d) => d.items.map((x) => x.exercise.name));
      expect(names(buildProgram(input({ days, equipment: ALL }), [], []))).toEqual(names(buildProgram(input({ days }), [], [])));
    }
  });
  it.each(SMALL)('local pequeño %s: cada grupo grande, dos días por semana', (label, equipment) => {
    for (const goal of GOAL_IDS) for (const days of DAY_OPTIONS) for (const minutes of [45, 60]) {
      const where = `${label} ${goal} ${days}d ${minutes}'`;
      const week = weeklyDays(check(input({ goal, days, minutes, equipment }), where));
      for (const g of MAIN_GROUPS) expect(week.get(g) ?? 0, `${where} ${g}`).toBeGreaterThanOrEqual(2);
    }
  });
  it('prefiere lo que ya se hace, también con barra', () => {
    const library: Exercise[] = [{ id: 'sq', name: 'Squat', muscle: 'Cuádriceps', type: 'weight_reps', catalogId: 'sentadilla-barra' }];
    const [day] = buildProgram(input({ equipment: SMALL[0][1] }), library, [done('sq', 1)]);
    expect(day.items[0].exercise.id).toBe('sq');
    // Sin haberla hecho nunca, se empieza por algo menos exigente.
    expect(buildProgram(input({ equipment: SMALL[0][1] }), library, [])[0].items[0].exercise.id).not.toBe('sq');
  });
  it('para ganar fuerza siempre hay algo pesado, también con poco', () => {
    for (const [label, equipment] of SMALL) for (const days of DAY_OPTIONS) for (const minutes of [45, 60, 90]) {
      const heavy = buildProgram(input({ goal: 'strength', days, minutes, equipment }), [], []).filter((d) => d.items.some((x) => x.repMin <= 6));
      expect(heavy.length, `${label} ${days}d ${minutes}'`).toBeGreaterThanOrEqual(2);
    }
  });
  it('al cambiar un ejercicio, las repeticiones son las del nuevo, y al volver, las de antes', () => {
    const i = input({ goal: 'strength', days: 6, minutes: 60 });
    const program = buildProgram(i, [], []);
    const list = candidates([], []);
    const pick = (id: string) => list.find((c) => c.exercise.catalogId === id)!;
    const original = program[0].items[0];
    const back = list.find((c) => c.exercise.id === original.exercise.id)!;
    expect(original.repMin).toBe(4);
    const light = swapItem(program, 0, 0, pick('flexiones'), i);
    expect(light[0].items[0].repMin).toBe(8);
    expect(swapItem(light, 0, 0, back, i)[0].items[0]).toEqual(original);
    // Un aislamiento en un hueco pesado no se hace pesado.
    const front = list.find((c) => c.movement.pattern === 'front')!;
    expect(swapItem(program, 0, 0, front, i)[0].items[0]).toMatchObject({ repMin: 8, restSeconds: 90 });
  });
  it('sin peso no pide cuatro repeticiones', () => {
    for (const day of buildProgram(input({ goal: 'strength', days: 4, minutes: 60, equipment: [] }), [], [])) {
      for (const x of day.items) if (x.exercise.type === 'reps') expect(x.repMin, x.exercise.name).toBeGreaterThanOrEqual(8);
    }
  });
  it('acaba con saco si se pide, y las rutinas llevan el nombre del sitio', () => {
    const program = buildProgram(input({ equipment: SMALL[2][1], cardio: true }), [], []);
    for (const day of program) expect(day.items.at(-1)).toMatchObject({ exercise: { catalogId: 'saco-boxeo' }, sets: 3, durationSec: 180, restSeconds: 60 });
    expect(buildProgram(input({ equipment: SMALL[2][1] }), [], []).flatMap((d) => d.items).some((x) => x.pattern === 'cardio')).toBe(false);
    let n = 0;
    const saved = toRoutines(program, { newId: () => `n${n++}`, order: 0, history: [], place: 'Local', takenNames: ['Cuerpo completo A · Local'] });
    expect(saved.routines.map((r) => r.name)).toEqual(['Cuerpo completo A · Local 2', 'Cuerpo completo B · Local', 'Cuerpo completo C · Local']);
    expect(saved.routines[0].exercises.at(-1)!.sets).toEqual([1, 2, 3].map(() => ({ type: 'normal', durationSec: 180 })));
  });
});
