import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { exportBackup, validateBackup } from '../../src/db/backup';
import { MfhDB } from '../../src/db/db';
import type { Exercise, Routine, Workout, WorkoutSet } from '../../src/db/schema';
import { KEEP, KEEP_SAFETY, listSnapshots, restoreSnapshot, safetyReason, takeSafetyCopy, takeSnapshot } from '../../src/db/snapshots';
import { achievements, bestWeekStreak, countRecords, newLevels } from '../../src/domain/achievements';
import { workoutsToCsv } from '../../src/domain/csv';
import { normalizePlan, todayPlan } from '../../src/domain/plan';
import { daysSinceMuscle, exerciseSessions, liveRecord, previousOfRoutine } from '../../src/domain/stats';
import { buildWorkoutFromRoutine, suggestRoutine } from '../../src/domain/workout';

const set = (weightKg: number, reps: number, extra: Partial<WorkoutSet> = {}): WorkoutSet => ({ type: 'normal', weightKg, reps, done: true, ...extra });
// Sin zona horaria: hora local, como la vive quien entrena.
const wk = (id: string, local: string, routineId: string | undefined, sets: WorkoutSet[], exerciseId = 'press'): Workout => ({
  id, routineId, name: routineId ?? 'Libre', startedAt: new Date(local).toISOString(), finishedAt: new Date(local).toISOString(), status: 'done',
  exercises: [{ exerciseId, restSeconds: 60, sets }],
});
const exercises = new Map<string, Exercise>([
  ['press', { id: 'press', name: 'Press; banca', muscle: 'Pecho', type: 'weight_reps' }],
  ['fondos', { id: 'fondos', name: 'Fondos', muscle: 'Tríceps', type: 'reps' }],
]);
const r = (id: string): Routine => ({ id, name: id, order: 0, updatedAt: '', exercises: [] });
const routines = [r('push'), r('pull'), r('legs')];

describe('plan semanal', () => {
  // 2026-12-30 es miércoles.
  const plan = ['push', null, null, 'pull', null, 'legs', null];
  const wed = new Date(2026, 11, 30, 12);
  it('descarta rutinas borradas y planes vacíos', () => {
    expect(normalizePlan(['push', 'borrada'], routines)).toEqual(['push', null, null, null, null, null, null]);
    expect(normalizePlan(['borrada'], routines)).toBeNull();
    expect(normalizePlan(undefined, routines)).toBeNull();
  });
  it('dice qué toca y cuándo ya está hecho', () => {
    const mon = new Date(2026, 11, 28, 12);
    expect(todayPlan(plan, routines, [], mon)).toMatchObject({ kind: 'routine', planned: true, routine: { id: 'push' } });
    const done = [wk('a', '2026-12-28T10:00:00', 'push', [set(1, 1)])];
    expect(todayPlan(plan, routines, done, mon)).toMatchObject({ kind: 'done', next: { day: 3, routine: { id: 'pull' } } });
  });
  it('en descanso recuerda lo que quedó pendiente esta semana', () => {
    expect(todayPlan(plan, routines, [], wed)).toMatchObject({ kind: 'rest', missed: { day: 0, routine: { id: 'push' } }, next: { day: 3 } });
    const done = [wk('a', '2026-12-29T10:00:00', 'push', [set(1, 1)])];
    expect(todayPlan(plan, routines, done, wed)).toMatchObject({ kind: 'rest', missed: undefined });
  });
  it('lo de la semana pasada no cuenta', () => {
    const done = [wk('a', '2026-12-27T10:00:00', 'push', [set(1, 1)])];
    expect(todayPlan(plan, routines, done, wed)).toMatchObject({ kind: 'rest', missed: { routine: { id: 'push' } } });
  });
  it('si hoy ya has entrenado no insiste, tocara esa rutina o no', () => {
    const today = [wk('d', '2026-12-30T09:00:00', 'pull', [set(1, 1)])];
    expect(todayPlan(plan, routines, today, wed)).toMatchObject({ kind: 'done', routine: { id: 'pull' } });
    expect(todayPlan(null, routines, today, wed)).toMatchObject({ kind: 'done', routine: { id: 'pull' } });
  });
  it('sin plan sugiere la más antigua, también tras un parón largo', () => {
    const history = [wk('a', '2026-10-24T10:00:00', 'push', [set(1, 1)]), wk('b', '2026-10-28T10:00:00', 'pull', [set(1, 1)])];
    expect(todayPlan(null, routines, history, wed)).toMatchObject({ kind: 'routine', planned: false, routine: { id: 'push' } });
    expect(suggestRoutine(routines, [])).toBeUndefined();
  });
});

describe('récords al momento', () => {
  const prior = exerciseSessions([wk('a', '2026-12-01T10:00:00', 'push', [set(60, 8)])], 'press');
  it('avisa del más importante que se bate', () => {
    expect(liveRecord(prior, 'weight_reps', [set(62.5, 5)], 0)).toEqual({ kind: 'weight', value: 62.5, previous: 60 });
    expect(liveRecord(prior, 'weight_reps', [set(60, 9)], 0)).toMatchObject({ kind: 'e1rm' });
    expect(liveRecord(prior, 'weight_reps', [set(60, 8)], 0)).toBeUndefined();
  });
  it('no repite la misma marca, ni cuenta el calentamiento o un ejercicio sin historial', () => {
    expect(liveRecord(prior, 'weight_reps', [set(62.5, 8), set(62.5, 8)], 1)).toBeUndefined();
    expect(liveRecord(prior, 'weight_reps', [set(100, 1, { type: 'warmup' })], 0)).toBeUndefined();
    expect(liveRecord([], 'weight_reps', [set(100, 1)], 0)).toBeUndefined();
  });
});

describe('logros, recuperación y comparación', () => {
  const history = [
    wk('a', '2026-12-01T10:00:00', 'push', [set(60, 10)]),
    wk('b', '2026-12-08T10:00:00', 'push', [set(65, 10)]),
    wk('c', '2026-12-15T23:30:00', 'pull', [set(0, 12)], 'fondos'),
  ];
  it('cuenta récords, racha y volumen', () => {
    expect(countRecords(history, exercises)).toBe(3); // peso, 1RM y volumen del día 8
    expect(bestWeekStreak(history)).toBe(3);
    expect(bestWeekStreak([history[0], history[2]])).toBe(1);
    // Cambio de hora de octubre y de marzo: las semanas siguen siendo consecutivas.
    expect(bestWeekStreak(['2026-10-19', '2026-10-26', '2026-11-02'].map((d) => wk(d, `${d}T10:00:00`, 'push', [])))).toBe(3);
    const all = achievements(history, exercises, [{ id: 'x', startedAt: '2026-12-02T10:00:00Z', distanceM: 5000 }]);
    expect(all.find((a) => a.id === 'workouts')).toMatchObject({ value: 3, level: 1, next: 10 });
    expect(all.find((a) => a.id === 'volume')!.value).toBeCloseTo(1.25);
    expect(all.find((a) => a.id === 'distance')).toMatchObject({ value: 5, level: 1 });
    expect(newLevels(achievements([], exercises), all).map((a) => a.id).sort()).toEqual(['distance', 'records', 'streak', 'workouts']);
  });
  it('días desde cada músculo, por día de calendario', () => {
    expect([...daysSinceMuscle(history, exercises, new Date(2026, 11, 16, 0, 30))]).toEqual([['Pecho', 8], ['Tríceps', 1]]);
    expect(daysSinceMuscle(history, exercises, new Date(2026, 11, 30)).has('Pecho')).toBe(false);
  });
  it('compara con la vez anterior de la misma rutina', () => {
    expect(previousOfRoutine(history[1], history)?.id).toBe('a');
    expect(previousOfRoutine(history[0], history)).toBeUndefined();
    expect(previousOfRoutine({ ...history[1], routineId: undefined }, history)).toBeUndefined();
  });
});

describe('CSV', () => {
  it('una fila por serie, con coma decimal y sin fórmulas', () => {
    const w = wk('a', '2026-12-01T10:05:00', 'push', [set(62.5, 8), set(60, 8, { rpe: 8.5 })]);
    w.name = '=SUMA(A1)';
    const csv = workoutsToCsv([w, { ...w, id: 'z', status: 'active' }], exercises);
    const lines = csv.trimEnd().split('\r\n');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(`2026-12-01;10:05;'=SUMA(A1);"Press; banca";Pecho;1;Normal;62,5;8;;;;`);
    expect(lines[2]).toContain(';60;8;;;8,5;');
  });
});

describe('copias automáticas', () => {
  let n = 0;
  let db: MfhDB;
  const open = async () => {
    db = new MfhDB(`snap-${n++}`);
    await db.exercises.bulkAdd([...exercises.values()]);
    await db.routines.add(r('push'));
    await db.workouts.add(wk('a', '2026-12-01T10:00:00', 'push', [set(60, 8)]));
    return db;
  };
  afterEach(() => db.delete());
  const day = (d: number) => new Date(2026, 11, d, 12);

  it('guarda una por día con cambios y solo las últimas', async () => {
    await open();
    expect(await takeSnapshot({ db, now: day(1) })).toBe(true);
    expect(await takeSnapshot({ db, now: day(1) })).toBe(false);
    expect(await takeSnapshot({ db, now: day(2) })).toBe(false); // sin cambios
    for (let d = 3; d < 14; d++) {
      await db.routines.put({ ...r('push'), name: `v${d}` });
      expect(await takeSnapshot({ db, now: day(d) })).toBe(true);
    }
    const all = await listSnapshots(db);
    expect(all).toHaveLength(KEEP);
    expect(all[0].id).toBe('2026-12-13');
  });
  const addRun = async (id: string) => {
    await db.activities.add({ id, sport: 'run', name: 'x', startedAt: '2026-12-01T10:00:00Z', elapsedSec: 1, movingSec: 1, distanceM: 1, source: 'gpx', splits: [], bests: [] });
    await db.tracks.add({ id, t: [0, 1], lat: [0, 1], lon: [0, 1], d: [0, 1] });
  };
  const safety = async () => (await listSnapshots(db)).filter((s) => safetyReason(s.id));

  it('recupera lo borrado, conserva los recorridos y permite volver atrás', async () => {
    await open();
    await addRun('vieja');
    await db.settings.put({ key: 'lastBackupAt', value: 'x' });
    await takeSnapshot({ db, now: day(1) });
    await db.workouts.clear();
    await addRun('nueva');
    await restoreSnapshot('2026-12-01', day(2), db);
    expect(await db.workouts.count()).toBe(1);
    expect(await db.activities.count()).toBe(1);
    expect((await exportBackup(db)).tracks).toHaveLength(1); // el recorrido huérfano no sale en las copias
    expect((await db.settings.get('lastBackupAt'))?.value).toBe('x');
    await restoreSnapshot((await safety())[0].id, day(3), db);
    expect(await db.workouts.count()).toBe(0);
    expect((await exportBackup(db)).tracks!.map((t) => t.id).sort()).toEqual(['nueva', 'vieja']);
    await expect(restoreSnapshot('no-existe', day(3), db)).rejects.toThrow('ya no existe');
  });
  it('recupera los recorridos aunque se haya importado encima', async () => {
    await open();
    await addRun('ruta');
    await takeSnapshot({ db, now: day(1) });
    await takeSafetyCopy('importar', day(1), db);
    await Promise.all([db.activities.clear(), db.tracks.clear()]);
    await restoreSnapshot('2026-12-01', day(2), db); // la diaria, que no los lleva
    expect(await db.tracks.count()).toBe(1);
  });
  it('probar varias copias seguidas no pierde el estado de partida', async () => {
    await open();
    await takeSnapshot({ db, now: day(1) });
    await db.routines.put({ ...r('push'), name: 'v2' });
    await takeSnapshot({ db, now: day(2) });
    await db.routines.put({ ...r('push'), name: 'lo de hoy' });
    for (let i = 0; i < 8; i++) await restoreSnapshot(i % 2 ? '2026-12-01' : '2026-12-02', new Date(2026, 11, 3, 12, i), db);
    const saved = (await db.snapshots.toArray()).filter((s) => safetyReason(s.id));
    expect(saved.some((s) => s.data.includes('lo de hoy'))).toBe(true);
    expect(saved.length).toBeLessThanOrEqual(KEEP_SAFETY);
  });
  it('la copia previa a importar se hace siempre, y terminar un entreno no la pisa', async () => {
    await open();
    await takeSnapshot({ db, now: day(1) });
    await db.workouts.add({ ...wk('curso', '2026-12-01T12:00:00', 'push', []), status: 'active' });
    await takeSafetyCopy('importar', day(1), db);
    await db.routines.put({ ...r('push'), name: 'archivo equivocado' });
    await takeSnapshot({ db, now: new Date(2026, 11, 1, 18), overwrite: true });
    const [copy] = await safety();
    expect(safetyReason(copy.id)).toBe('importar');
    await db.workouts.clear();
    await restoreSnapshot(copy.id, day(2), db);
    expect((await db.routines.get('push'))?.name).toBe('push');
    expect((await db.workouts.get('curso'))?.status).toBe('active'); // también el entreno en curso
  });
  it('sin datos no guarda nada', async () => {
    db = new MfhDB(`snap-${n++}`);
    expect(await takeSnapshot({ db })).toBe(false);
  });
  it('un entreno en curso sobrevive entero a una copia', () => {
    const routine: Routine = { ...r('push'), exercises: [{ exerciseId: 'press', restSeconds: 90, sets: [{ type: 'normal', weightKg: 60, reps: 8 }] }] };
    const w = buildWorkoutFromRoutine(routine, []);
    const back = validateBackup(JSON.parse(JSON.stringify({ app: 'mfh', version: 1, exercises: [...exercises.values()], routines: [], workouts: [w] })));
    expect(back.workouts[0]).toEqual(w);
  });
  it('una copia con un entreno en curso conserva la hora de la última serie', () => {
    const base = { app: 'mfh', version: 1, exercises: [...exercises.values()], routines: [] };
    const w = { ...wk('a', '2026-12-01T10:00:00', 'push', []), status: 'active', lastSetAt: '2026-12-01T11:00:00Z' };
    expect(validateBackup({ ...base, workouts: [w] }).workouts[0].lastSetAt).toBe('2026-12-01T11:00:00Z');
    expect(validateBackup({ ...base, workouts: [{ ...w, lastSetAt: 'ayer' }] }).workouts[0]).not.toHaveProperty('lastSetAt');
  });
});
