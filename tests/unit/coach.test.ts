import { describe, expect, it } from 'vitest';
import type { Activity, Exercise, Progression, Routine, Workout, WorkoutExercise } from '../../src/db/schema';
import { activeTips, answer, cardioMinutes, coachTips, exerciseIssues, groupLoads, liveLine, resetFor, reviewWorkout, weekPace, type CoachInput } from '../../src/domain/coach';
import type { WeekPlan } from '../../src/domain/plan';

/** Jueves. */
const NOW = new Date(2026, 11, 24, 12);
const EX: Exercise[] = [
  { id: 'pecho', name: 'Press', muscle: 'Pecho', type: 'weight_reps', catalogId: 'press-pecho-maquina' },
  { id: 'espalda', name: 'Remo', muscle: 'Espalda alta', type: 'weight_reps', catalogId: 'remo-polea' },
  { id: 'pierna', name: 'Prensa', muscle: 'Cuádriceps', type: 'weight_reps', catalogId: 'prensa' },
  { id: 'femoral', name: 'Femoral', muscle: 'Isquios', type: 'weight_reps', catalogId: 'curl-femoral-sentado' },
  { id: 'asistida', name: 'Dominada Asistida', muscle: 'Dorsales', type: 'weight_reps', catalogId: 'dominada-asistida' },
  { id: 'cinta', name: 'Cinta', muscle: 'Cardio', type: 'distance_duration', catalogId: 'cinta' },
];
const exercises = new Map(EX.map((e) => [e.id, e]));
const P: Progression = { repMin: 8, repMax: 10, increment: 2.5 };
type Spec = [id: string, kg: number, reps: number, sets?: number];
const wk = (daysAgo: number, specs: Spec[], progression: Progression | null = P): Workout => ({
  id: `w${daysAgo}`,
  name: 'x',
  startedAt: new Date(2026, 11, 24 - daysAgo, 9).toISOString(),
  status: 'done',
  exercises: specs.map(([exerciseId, weightKg, reps, sets = 3]) => ({
    exerciseId,
    restSeconds: 60,
    progression,
    sets: Array.from({ length: sets }, () => ({ type: 'normal', done: true, weightKg, reps })),
  })),
});
const routine = (id: string, over: Partial<Routine> = {}): Routine => ({ id, name: id.toUpperCase(), order: 0, updatedAt: '', exercises: [], ...over });
const base = (o: Partial<CoachInput> = {}): CoachInput => ({
  workouts: [], exercises, routines: [routine('a')], activities: [], plan: null, today: { kind: 'none' }, goal: 'health', now: NOW, ...o,
});
const ids = (o: Partial<CoachInput>) => coachTips(base(o)).map((t) => t.id);
/** Cuerpo completo cada 2-3 días, siempre mejorando. */
const steady = [0, 2, 4, 7, 9, 11, 14, 16, 18, 21, 23, 25, 28, 30, 32].map((d) => {
  const kg = 100 - d;
  return wk(d, [['pecho', kg, 9], ['espalda', kg, 9], ['pierna', kg, 9], ['femoral', kg, 9]]);
});

describe('coachTips', () => {
  it('sin entrenos saluda y ofrece crear un programa solo si no hay rutinas', () => {
    expect(coachTips(base())[0]).toMatchObject({ id: 'welcome', actions: [{ kind: 'start', routineId: 'a' }] });
    expect(coachTips(base({ routines: [] }))[0].actions[0]).toMatchObject({ path: '/program' });
  });
  it('si todo va bien no inventa problemas', () => {
    const tips = coachTips(base({ workouts: steady }));
    expect(tips.every((t) => t.tone === 'good')).toBe(true);
  });
  it('con pocos datos no juzga', () => {
    const tips = coachTips(base({ workouts: [wk(1, [['pecho', 50, 9]]), wk(3, [['pecho', 50, 9]])] }));
    expect(tips.map((t) => t.id)).toEqual(['ok']);
    expect(tips[0].text).toContain('pocos datos');
  });
  it('tras un parón invita a volver y se calla lo demás', () => {
    expect(ids({ workouts: steady.filter((w) => w.startedAt < wk(10, []).startedAt) })[0]).toBe('comeback');
    expect(ids({ workouts: steady.filter((w) => w.startedAt < wk(10, []).startedAt) })).not.toContain('frequency');
    expect(ids({ workouts: steady })).not.toContain('comeback');
  });
  it('avisa del grupo que se trabaja menos de dos días por semana', () => {
    const noLegs = steady.map((w) => ({ ...w, exercises: w.exercises.filter((e) => e.exerciseId !== 'pierna' && e.exerciseId !== 'femoral') }));
    const tip = coachTips(base({ workouts: noLegs })).find((t) => t.id === 'frequency')!;
    expect(tip.title).toBe('Te falta trabajo de cuádriceps e isquios y glúteos');
    expect(ids({ workouts: steady })).not.toContain('frequency');
    expect(tip.actions[0]).toMatchObject({ path: '/program' });
    const legs = routine('b', { exercises: ['pierna', 'femoral'].map((exerciseId) => ({ exerciseId, restSeconds: 60, sets: [] })) });
    const covered = coachTips(base({ workouts: noLegs, routines: [routine('a'), legs] })).find((t) => t.id === 'frequency')!;
    expect(covered.actions[0]).toMatchObject({ kind: 'start', routineId: 'b' });
  });
  it('las series semanales solo importan si se busca ganar músculo', () => {
    const light = steady.map((w) => ({ ...w, exercises: w.exercises.map((e) => ({ ...e, sets: e.sets.slice(0, 2) })) }));
    expect(ids({ workouts: light, goal: 'muscle' })).toContain('volume');
    expect(ids({ workouts: light })).not.toContain('volume');
    expect(ids({ workouts: steady, goal: 'muscle' })).not.toContain('volume');
  });
  it('del cardio solo habla si se registra y no llega', () => {
    const run = (min: number): Activity[] =>
      [2, 9, 16, 23].map((d) => ({ id: `a${d}`, sport: 'run', name: '', startedAt: wk(d, []).startedAt, elapsedSec: min * 60, movingSec: min * 60, distanceM: 1, source: 'gpx', splits: [], bests: [] }));
    expect(ids({ workouts: steady })).not.toContain('cardio');
    expect(ids({ workouts: steady, activities: run(60) })).toContain('cardio');
    expect(ids({ workouts: steady, activities: run(200) })).not.toContain('cardio');
    expect(ids({ workouts: steady, activities: run(60), goal: 'strength' })).not.toContain('cardio');
  });
  it('un consejo descartado vuelve a la semana', () => {
    const tips = coachTips(base({ workouts: [] }));
    expect(activeTips(tips, { welcome: new Date(NOW.getTime() - 3 * 86_400_000).toISOString() }, NOW)).toEqual([]);
    expect(activeTips(tips, { welcome: new Date(NOW.getTime() - 8 * 86_400_000).toISOString() }, NOW)).toEqual(tips);
  });
});

describe('ritmo de la semana', () => {
  const plan: WeekPlan = ['a', null, 'a', null, 'a', 'a', null];
  it('compara con el plan y cuenta los días que quedan', () => {
    expect(weekPace([wk(2, [['pecho', 50, 9]])], plan, NOW)).toEqual({ done: 1, target: 4, planned: true, left: 4, trainedToday: false });
    expect(weekPace([wk(0, [['pecho', 50, 9]])], plan, NOW)).toMatchObject({ left: 3, trainedToday: true });
  });
  it('sin plan usa la costumbre, y sin costumbre no opina', () => {
    expect(weekPace(steady, null, NOW)).toMatchObject({ target: 3, planned: false });
    expect(weekPace([wk(2, [['pecho', 50, 9]])], null, NOW)).toBeUndefined();
  });
  it('avisa cuando hay que entrenar hoy para llegar, no antes', () => {
    const workouts = [wk(5, [['pecho', 50, 9]])];
    const full: WeekPlan = ['a', 'a', null, 'a', null, 'a', 'a'];
    const today = { kind: 'routine', routine: routine('a'), planned: true } as const;
    expect(coachTips(base({ workouts, plan: ['a', 'a', null, 'a', null, null, 'a'], today }))[0]).toMatchObject({ id: 'week-pace', title: 'Hoy conviene entrenar' });
    expect(coachTips(base({ workouts, plan: full, today }))[0]).toMatchObject({ title: 'Aún puedes salvar la semana', actions: [{ kind: 'start', routineId: 'a' }] });
    expect(ids({ workouts, plan: ['a', null, null, 'a', null, null, null], today })).not.toContain('week-pace');
  });
});

describe('ejercicios que no avanzan', () => {
  it('peso demasiado alto: propone uno con el que llegar al mínimo', () => {
    const w = [wk(8, [['pecho', 80, 5]]), wk(4, [['pecho', 80, 6]]), wk(1, [['pecho', 80, 6]])];
    const [issue] = exerciseIssues(w, exercises, [], NOW);
    expect(issue).toMatchObject({ kind: 'heavy', sessions: 3, suggest: { weightKg: 72.5, reps: 8 } });
    expect(exerciseIssues([...w.slice(0, 2), wk(1, [['pecho', 80, 8]])], exercises, [], NOW)).toEqual([]);
  });
  it('estancado: tres sesiones sin mejorar, y bajar un 10 %', () => {
    const w = [12, 9, 6, 3].map((d) => wk(d, [['pecho', 80, 9]]));
    expect(exerciseIssues(w, exercises, [], NOW)[0]).toMatchObject({ kind: 'stall', sessions: 3, suggest: { weightKg: 70, reps: 8 } });
    expect(exerciseIssues(w.slice(1), exercises, [], NOW)).toEqual([]);
  });
  it('tras bajar el peso solo cuenta lo nuevo, aunque tarde semanas en recuperarse', () => {
    const before = [70, 63, 56, 49].map((d) => wk(d, [['pecho', 100, 8]]));
    const start = { at: wk(45, []).startedAt, weightKg: 90, reps: 8 };
    const plan = routine('a', { exercises: [{ exerciseId: 'pecho', restSeconds: 60, sets: [], progression: { ...P, start } }] });
    expect(exerciseIssues([...before, wk(46, [['pecho', 100, 8]])], exercises, [plan], new Date(2026, 11, 24 - 44))).toEqual([]);
    const after = [wk(42, [['pecho', 90, 8]], { ...P, start }), wk(35, [['pecho', 90, 9]]), wk(28, [['pecho', 90, 10]]), wk(21, [['pecho', 92.5, 8]]), wk(14, [['pecho', 92.5, 9]]), wk(7, [['pecho', 92.5, 10]]), wk(1, [['pecho', 95, 8]])];
    expect(exerciseIssues([...before, ...after], exercises, [plan], NOW)).toEqual([]);
    // Si desde entonces se vuelve a parar de verdad, sí avisa.
    const stuck = [wk(42, [['pecho', 90, 9]], { ...P, start }), ...[35, 28, 21, 14, 7].map((d) => wk(d, [['pecho', 90, 9]]))];
    expect(exerciseIssues([...before, ...stuck], exercises, [plan], NOW)[0]).toMatchObject({ kind: 'stall', sessions: 5 });
  });
  it('volver de un parón con menos peso no es estancarse, ni mejorar poco a poco', () => {
    const before = [60, 57, 54].map((d) => wk(d, [['pecho', 100, 9]]));
    const back = [10, 7, 4, 1].map((d, i) => wk(d, [['pecho', 85, 8 + Math.min(i, 2)]]));
    expect(exerciseIssues([...before, ...back], exercises, [], NOW)).toEqual([]);
    expect(exerciseIssues([wk(13, [['pecho', 100, 9]]), wk(10, [['pecho', 85, 8]]), wk(7, [['pecho', 85, 9]]), wk(3, [['pecho', 85, 10]])], exercises, [], NOW)).toEqual([]);
  });
  it('ignora ejercicios abandonados y asistidos, donde menos kilos es mejor', () => {
    expect(exerciseIssues([52, 49, 46, 43].map((d) => wk(d, [['pecho', 80, 9]])), exercises, [], NOW)).toEqual([]);
    expect(exerciseIssues([12, 9, 6, 3].map((d, i) => wk(d, [['asistida', 40 - i * 5, 9]])), exercises, [], NOW)).toEqual([]);
    expect(exerciseIssues([6, 3].map((d) => wk(d, [['asistida', 30, 5]])), exercises, [], NOW)).toEqual([]);
  });
  it('cambiar el rango de repeticiones no convierte lo anterior en fallos', () => {
    const w = [15, 12, 9, 6].map((d, i) => wk(d, [['pecho', 90 + i, 5]], { repMin: 4, repMax: 6, increment: 2.5 }));
    expect(exerciseIssues([...w, wk(2, [['pecho', 80, 7]])], exercises, [], NOW)).toEqual([]);
  });
  it('sin peso apuntado, el progreso son las repeticiones', () => {
    expect(exerciseIssues([9, 6, 3].map((d, i) => wk(d, [['pecho', 0, 8 + i * 2]])), exercises, [], NOW)).toEqual([]);
  });
  it('el nuevo peso se adapta al rango de cada rutina', () => {
    expect(resetFor(P, 90, 8)).toEqual({ weightKg: 90, reps: 8 });
    const light = resetFor({ repMin: 15, repMax: 20, increment: 2.5 }, 90, 4);
    expect(light.reps).toBe(15);
    expect(light.weightKg).toBeLessThan(75);
  });
});

describe('reparto por grupos', () => {
  it('cuenta días, también del trabajo indirecto, y series del músculo principal', () => {
    const { loads, perWeek } = groupLoads(steady, exercises, NOW)!;
    expect(perWeek).toBe(3);
    const of = (g: string) => loads.find((l) => l.group === g)!;
    expect(of('Pecho')).toMatchObject({ days: 3, sets: 9 });
    expect(of('Hombros')).toMatchObject({ days: 3, sets: 0 });
    expect(groupLoads(steady.slice(0, 3), exercises, NOW)).toBeUndefined();
  });
});

describe('preguntas', () => {
  it('no compara con un mes a medias', () => {
    const rows = (ws: Workout[]) => answer('progress', base({ workouts: ws })).rows!.map((r) => r.value).join(' ');
    expect(rows(steady)).not.toMatch(/antes|%/);
    expect(rows([...steady, wk(50, [['pecho', 40, 9]]), wk(54, [['pecho', 40, 9]])])).toMatch(/antes 5.*%/);
  });
  it('todas responden con y sin datos', () => {
    for (const workouts of [[], steady]) {
      for (const q of ['today', 'progress', 'missing', 'stalled'] as const) expect(answer(q, base({ workouts })).text.length).toBeGreaterThan(10);
    }
  });
  it('¿qué hago hoy? avisa si ayer se trabajó lo mismo', () => {
    const r = routine('a', { exercises: [{ exerciseId: 'pecho', restSeconds: 60, sets: [] }] });
    const a = answer('today', base({ workouts: [wk(1, [['pecho', 50, 9]])], today: { kind: 'routine', routine: r, planned: false } }));
    expect(a.note).toContain('pecho');
    expect(a.actions[0]).toMatchObject({ kind: 'start', routineId: 'a' });
  });
});

describe('durante y después', () => {
  const item = (reps: number, done = [true, false]): WorkoutExercise => ({
    exerciseId: 'pecho', restSeconds: 60, progression: P, sets: done.map((d) => ({ type: 'normal', done: d, weightKg: 80, reps })),
  });
  it('solo habla si aporta algo', () => {
    const o = { record: false, last: false };
    expect(liveLine(item(9), 0, o)).toBeUndefined();
    expect(liveLine(item(6), 0, o)?.text).toContain('77,5 kg');
    expect(liveLine(item(6, [true, true]), 0, o)).toBeUndefined();
    expect(liveLine(item(10), 0, o)?.text).toContain('82,5 kg');
    expect(liveLine(item(6), 0, { record: true, last: false })?.pose).toBe('celebra');
    expect(liveLine(item(9), 0, { record: false, last: true })?.pose).toBe('descansa');
  });
  it('el resumen dice qué subir y qué bajar', () => {
    const r = reviewWorkout(wk(0, [['pecho', 80, 10], ['espalda', 60, 6], ['pierna', 100, 9]]), [], exercises);
    expect(r.points).toHaveLength(2);
    expect(r.points[0]).toContain('Press');
    expect(r.points[1]).toContain('Remo');
    expect(reviewWorkout(wk(0, [['pierna', 100, 9]]), [], exercises).points[0]).toContain('Mismo plan');
  });
});

describe('medias que no engañan', () => {
  it('tras unas vacaciones se empieza a contar de nuevo', () => {
    const w = [...steady.map((_, i) => ({ ...wk(24 + i * 2, [['pecho', 60, 9], ['pierna', 60, 9]]), id: `v${i}` })), wk(3, [['pecho', 60, 9]]), wk(1, [['pecho', 60, 9]])];
    expect(ids({ workouts: w })).not.toContain('frequency');
    expect(ids({ workouts: w })).not.toContain('days');
  });
  it('con un entreno por semana pide más días, no otro reparto', () => {
    const w = [27, 20, 13, 6].map((d) => wk(d, [['pecho', 90 - d, 9], ['espalda', 90 - d, 9], ['pierna', 90 - d, 9]]));
    const got = ids({ workouts: w });
    expect(got).toContain('days');
    expect(got).not.toContain('frequency');
  });
  it('el cardio se divide entre las semanas registradas', () => {
    const run = (d: number): Activity => ({ id: `a${d}`, sport: 'run', name: '', startedAt: wk(d, []).startedAt, elapsedSec: 3600, movingSec: 3600, distanceM: 1, source: 'gpx', splits: [], bests: [] });
    expect(cardioMinutes([1, 2, 3].map(run), [], exercises, NOW)).toBeUndefined();
    expect(cardioMinutes([1, 6, 13].map(run), [], exercises, NOW)).toBe(90);
  });
  it('con rutinas sin estrenar no dice que falten', () => {
    expect(answer('today', base()).actions[0]).toMatchObject({ kind: 'start', routineId: 'a' });
    expect(answer('today', base({ routines: [] })).actions[0]).toMatchObject({ path: '/program' });
  });
  it('un entreno solo de cardio no habla de repeticiones', () => {
    expect(reviewWorkout(wk(0, [['cinta', 0, 0]], null), [], exercises).points[0]).not.toContain('repetición');
  });
});
