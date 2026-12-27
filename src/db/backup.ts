import type { MfhDB } from './db';
import type {
  Activity,
  BestEffort,
  Exercise,
  ExerciseType,
  Gear,
  GearKind,
  MeasureKind,
  Measurement,
  PlannedSet,
  Progression,
  Routine,
  RoutineExercise,
  SetType,
  Setting,
  Split,
  Sport,
  Track,
  Workout,
  WorkoutExercise,
  WorkoutSet,
} from './schema';

export interface Backup {
  app: 'mfh';
  version: 1;
  exportedAt: string;
  exercises: Exercise[];
  routines: Routine[];
  workouts: Workout[];
  settings: Setting[];
  /** Medidas corporales. Opcional: las copias antiguas no lo traen. */
  measurements?: Measurement[];
  /** Cardio. Opcional: las copias antiguas no lo traen. */
  activities?: Activity[];
  tracks?: Track[];
  gear?: Gear[];
}

export interface ImportResult {
  exercises: number;
  routines: number;
  workouts: number;
}

/** Ajustes que describen este dispositivo y no deben viajar en una copia. */
const LOCAL_ONLY_SETTINGS = new Set(['lastBackupAt']);

export async function exportBackup(db: MfhDB, now = new Date()): Promise<Backup> {
  const [exercises, routines, workouts, settings, measurements, activities, tracks, gear] = await Promise.all([
    db.exercises.toArray(),
    db.routines.toArray(),
    db.workouts.toArray(),
    db.settings.toArray(),
    db.measurements.toArray(),
    db.activities.toArray(),
    db.tracks.toArray(),
    db.gear.toArray(),
  ]);
  const activityIds = new Set(activities.map((a) => a.id));
  return {
    app: 'mfh',
    version: 1,
    exportedAt: now.toISOString(),
    exercises,
    routines,
    workouts,
    settings: settings.filter((s) => !LOCAL_ONLY_SETTINGS.has(s.key)),
    measurements,
    activities,
    // Tras recuperar una copia pueden quedar guardados recorridos de actividades que ya no están.
    tracks: tracks.filter((t) => activityIds.has(t.id)),
    gear,
  };
}

class BackupError extends Error {}

const EXERCISE_TYPES: ExerciseType[] = ['weight_reps', 'reps', 'duration', 'distance_duration'];
const SET_TYPES: SetType[] = ['normal', 'warmup', 'dropset', 'failure'];
// Solo tipos importados de ./schema: este módulo también se ejecuta desde Node en scripts/.
const MEASURE_KINDS: MeasureKind[] = ['weight', 'fat', 'waist', 'chest', 'arm', 'thigh', 'hips'];
const SPORT_KINDS: Sport[] = ['run', 'ride', 'walk', 'hike', 'other'];
const GEAR_KIND_LIST: GearKind[] = ['shoes', 'bike', 'other'];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || v === '') throw new BackupError(`Falta un texto en ${where}.`);
  return v;
}

function optStr(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function optNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
}

function isoDate(v: unknown, where: string): string {
  const s = str(v, where);
  if (Number.isNaN(Date.parse(s))) throw new BackupError(`Fecha no válida en ${where}.`);
  return s;
}

function arr(v: unknown, where: string): unknown[] {
  if (!Array.isArray(v)) throw new BackupError(`Se esperaba una lista en ${where}.`);
  return v;
}

/** Quita las claves con valor undefined para no guardar ruido. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

function parsePlannedSet(v: unknown, where: string): PlannedSet {
  if (!isObj(v)) throw new BackupError(`Serie no válida en ${where}.`);
  const type = SET_TYPES.includes(v.type as SetType) ? (v.type as SetType) : 'normal';
  return compact({
    type,
    weightKg: optNum(v.weightKg),
    reps: optNum(v.reps),
    durationSec: optNum(v.durationSec),
    distanceM: optNum(v.distanceM),
  });
}

function parseWorkoutSet(v: unknown, where: string): WorkoutSet {
  const base = parsePlannedSet(v, where);
  const o = v as Record<string, unknown>;
  const values = (x: unknown) =>
    isObj(x)
      ? compact({
          weightKg: optNum(x.weightKg),
          reps: optNum(x.reps),
          durationSec: optNum(x.durationSec),
          distanceM: optNum(x.distanceM),
          rpe: optNum(x.rpe),
        })
      : undefined;
  return compact({
    ...base,
    rpe: optNum(o.rpe),
    done: o.done === true,
    hint: values(o.hint),
    prev: values(o.prev),
    plan: optNum(o.plan),
    plannedKg: o.plannedKg === null ? null : optNum(o.plannedKg),
    carried: o.carried === true ? true : undefined,
  });
}

function parseProgression(v: unknown): Progression | null | undefined {
  if (v === null) return null;
  if (!isObj(v)) return undefined;
  const repMin = optNum(v.repMin);
  const repMax = optNum(v.repMax);
  const increment = optNum(v.increment);
  if (repMin === undefined || repMax === undefined || increment === undefined || repMax < repMin) return undefined;
  const p: Progression = { repMin, repMax, increment };
  if (isObj(v.start)) {
    const at = optStr(v.start.at);
    const reps = optNum(v.start.reps);
    const weightKg = optNum(v.start.weightKg);
    if (at !== undefined && reps !== undefined) p.start = { at, reps, ...(weightKg !== undefined ? { weightKg } : {}) };
  }
  return p;
}

function parseSlot(v: unknown, where: string) {
  if (!isObj(v)) throw new BackupError(`Ejercicio no válido en ${where}.`);
  return {
    progression: parseProgression(v.progression),
    exerciseId: str(v.exerciseId, `${where} (exerciseId)`),
    notes: optStr(v.notes),
    restSeconds: optNum(v.restSeconds) ?? 0,
    supersetId: optNum(v.supersetId),
    rawSets: arr(v.sets, `${where} (sets)`),
  };
}

function parseExercise(v: unknown, i: number): Exercise {
  const where = `ejercicio ${i + 1}`;
  if (!isObj(v)) throw new BackupError(`Dato no válido en ${where}.`);
  if (!EXERCISE_TYPES.includes(v.type as ExerciseType)) {
    throw new BackupError(`Tipo de ejercicio desconocido en ${where}.`);
  }
  return compact({
    id: str(v.id, `${where} (id)`),
    name: str(v.name, `${where} (name)`),
    muscle: optStr(v.muscle) ?? 'Otro',
    type: v.type as ExerciseType,
    hevyTemplateId: optStr(v.hevyTemplateId),
    catalogId: optStr(v.catalogId),
    custom: v.custom === true ? true : undefined,
  });
}

function parseRoutineExercises(v: unknown, where: string): RoutineExercise[] {
  return arr(v, `${where} (exercises)`).map((e, j) => {
    const { rawSets, ...slot } = parseSlot(e, `${where}, ejercicio ${j + 1}`);
    return compact({ ...slot, sets: rawSets.map((s) => parsePlannedSet(s, where)) });
  });
}

function parseRoutine(v: unknown, i: number): Routine {
  const where = `rutina ${i + 1}`;
  if (!isObj(v)) throw new BackupError(`Dato no válido en ${where}.`);
  const exercises = parseRoutineExercises(v.exercises, where);
  return {
    id: str(v.id, `${where} (id)`),
    name: str(v.name, `${where} (name)`),
    order: optNum(v.order) ?? i,
    exercises,
    updatedAt: optStr(v.updatedAt) ?? new Date(0).toISOString(),
  };
}

function parseWorkout(v: unknown, i: number): Workout {
  const where = `entreno ${i + 1}`;
  if (!isObj(v)) throw new BackupError(`Dato no válido en ${where}.`);
  const exercises: WorkoutExercise[] = arr(v.exercises, `${where} (exercises)`).map((e, j) => {
    const { rawSets, ...slot } = parseSlot(e, `${where}, ejercicio ${j + 1}`);
    const { slot: position, insteadOf } = e as Record<string, unknown>;
    return compact({
      ...slot,
      slot: optNum(position),
      insteadOf: optNum(insteadOf),
      sets: rawSets.map((s) => parseWorkoutSet(s, where)),
    });
  });
  const status = v.status === 'active' ? 'active' : 'done';
  return compact({
    id: str(v.id, `${where} (id)`),
    routineId: optStr(v.routineId),
    name: str(v.name, `${where} (name)`),
    startedAt: isoDate(v.startedAt, `${where} (startedAt)`),
    finishedAt: v.finishedAt === undefined ? undefined : isoDate(v.finishedAt, `${where} (finishedAt)`),
    status,
    lastSetAt: status === 'active' && typeof v.lastSetAt === 'string' && !Number.isNaN(Date.parse(v.lastSetAt)) ? v.lastSetAt : undefined,
    base: status === 'active' && Array.isArray(v.base) ? parseRoutineExercises(v.base, where) : undefined,
    notes: optStr(v.notes),
    exercises,
  } satisfies Workout);
}

/* ---------- Cardio ---------- */

function numbers(v: unknown, length?: number): number[] | undefined {
  if (!Array.isArray(v) || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
  return length === undefined || v.length === length ? (v as number[]) : undefined;
}

function parseActivity(v: unknown): Activity | undefined {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.name !== 'string') return undefined;
  if (!SPORT_KINDS.includes(v.sport as Sport)) return undefined;
  if (typeof v.startedAt !== 'string' || Number.isNaN(Date.parse(v.startedAt))) return undefined;
  const distanceM = optNum(v.distanceM);
  const elapsedSec = optNum(v.elapsedSec);
  const movingSec = optNum(v.movingSec);
  if (distanceM === undefined || elapsedSec === undefined || movingSec === undefined) return undefined;
  const splits: Split[] = (Array.isArray(v.splits) ? v.splits : []).flatMap((s) => {
    if (!isObj(s)) return [];
    const km = optNum(s.km);
    const d = optNum(s.distanceM);
    const sec = optNum(s.sec);
    if (km === undefined || d === undefined || sec === undefined) return [];
    return [compact({ km, distanceM: d, sec, elevGainM: optNum(s.elevGainM), avgHr: optNum(s.avgHr) })];
  });
  const bests: BestEffort[] = (Array.isArray(v.bests) ? v.bests : []).flatMap((b) => {
    if (!isObj(b)) return [];
    const d = optNum(b.distanceM);
    const sec = optNum(b.sec);
    return d === undefined || sec === undefined ? [] : [{ distanceM: d, sec }];
  });
  return compact({
    id: v.id,
    sport: v.sport as Sport,
    name: v.name,
    startedAt: v.startedAt,
    elapsedSec,
    movingSec,
    distanceM,
    elevGainM: optNum(v.elevGainM),
    avgHr: optNum(v.avgHr),
    maxHr: optNum(v.maxHr),
    avgCadence: optNum(v.avgCadence),
    gearId: optStr(v.gearId),
    notes: optStr(v.notes),
    source: v.source === 'tcx' ? ('tcx' as const) : ('gpx' as const),
    splits,
    bests,
  });
}

function parseTrack(v: unknown): Track | undefined {
  if (!isObj(v) || typeof v.id !== 'string') return undefined;
  const t = numbers(v.t);
  if (!t || t.length < 2) return undefined;
  const lat = numbers(v.lat, t.length);
  const lon = numbers(v.lon, t.length);
  const d = numbers(v.d, t.length);
  if (!lat || !lon || !d) return undefined;
  return compact({ id: v.id, t, lat, lon, d, ele: numbers(v.ele, t.length), hr: numbers(v.hr, t.length) });
}

function parseGear(v: unknown): Gear | undefined {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.name !== 'string' || v.name === '') return undefined;
  return compact({
    id: v.id,
    name: v.name,
    kind: GEAR_KIND_LIST.includes(v.kind as GearKind) ? (v.kind as GearKind) : ('other' as const),
    baseKm: optNum(v.baseKm),
    retired: v.retired === true ? true : undefined,
  });
}

const parseList = <T>(v: unknown, parse: (x: unknown) => T | undefined): T[] =>
  Array.isArray(v) ? v.flatMap((x) => parse(x) ?? []) : [];

/**
 * Comprueba que un JSON es una copia de MFH y devuelve una versión limpia.
 * Lanza un Error con un mensaje en español si no lo es.
 */
export function validateBackup(data: unknown): Backup {
  if (!isObj(data) || data.app !== 'mfh') {
    throw new BackupError('Este archivo no es una copia de Fitness.');
  }
  if (data.version !== 1) {
    throw new BackupError('La copia es de una versión de la app que esta no entiende.');
  }
  const exercises = arr(data.exercises, 'exercises').map(parseExercise);
  const routines = arr(data.routines, 'routines').map(parseRoutine);
  const workouts = arr(data.workouts, 'workouts').map(parseWorkout);
  const settings: Setting[] = Array.isArray(data.settings)
    ? data.settings.flatMap((s) =>
        isObj(s) && typeof s.key === 'string' && !LOCAL_ONLY_SETTINGS.has(s.key)
          ? [{ key: s.key, value: s.value }]
          : [],
      )
    : [];

  const measurements: Measurement[] = Array.isArray(data.measurements)
    ? data.measurements.flatMap((m) => {
        if (!isObj(m) || typeof m.id !== 'string' || !MEASURE_KINDS.includes(m.kind as MeasureKind)) return [];
        const value = optNum(m.value);
        if (value === undefined || typeof m.date !== 'string' || Number.isNaN(Date.parse(m.date))) return [];
        return [{ id: m.id, kind: m.kind as MeasureKind, date: m.date, value }];
      })
    : [];

  const gear = parseList(data.gear, parseGear);
  const gearIds = new Set(gear.map((g) => g.id));
  const activities = parseList(data.activities, parseActivity).map((a) => {
    if (a.gearId === undefined || gearIds.has(a.gearId)) return a;
    const { gearId: _unknown, ...rest } = a;
    return rest;
  });
  const activityIds = new Set(activities.map((a) => a.id));

  const known = new Set(exercises.map((e) => e.id));
  for (const owner of [...routines, ...workouts]) {
    for (const ex of owner.exercises) {
      if (!known.has(ex.exerciseId)) {
        throw new BackupError(`"${owner.name}" usa un ejercicio que no está en la copia.`);
      }
    }
  }
  return {
    app: 'mfh',
    version: 1,
    exportedAt: optStr(data.exportedAt) ?? new Date(0).toISOString(),
    exercises,
    routines,
    workouts,
    settings,
    measurements,
    activities,
    // Un recorrido sin su actividad no sirve de nada.
    tracks: parseList(data.tracks, parseTrack).filter((t) => activityIds.has(t.id)),
    gear,
  };
}

/**
 * Importa una copia ya validada.
 * - 'merge': añade y actualiza por id; no borra nada y no toca los ajustes existentes.
 * - 'replace': borra todo lo que hay y deja solo el contenido de la copia.
 */
export async function importBackup(
  db: MfhDB,
  backup: Backup,
  mode: 'merge' | 'replace',
): Promise<ImportResult> {
  const tables = [db.exercises, db.routines, db.workouts, db.settings, db.measurements, db.activities, db.tracks, db.gear];
  await db.transaction('rw', tables, async () => {
    if (mode === 'replace') {
      await Promise.all([
        db.exercises.clear(),
        db.routines.clear(),
        db.workouts.clear(),
        db.settings.clear(),
        db.measurements.clear(),
        db.activities.clear(),
        db.tracks.clear(),
        db.gear.clear(),
      ]);
      await db.settings.bulkPut(backup.settings);
    }
    let workouts = backup.workouts;
    if (mode === 'merge') {
      // No puede haber dos entrenos en curso a la vez: gana el que ya está en el dispositivo.
      const hasActive = (await db.workouts.where('status').equals('active').count()) > 0;
      if (hasActive) workouts = workouts.filter((w) => w.status !== 'active');
    }
    await db.exercises.bulkPut(backup.exercises);
    await db.routines.bulkPut(backup.routines);
    await db.workouts.bulkPut(workouts);
    await db.measurements.bulkPut(backup.measurements ?? []);
    await db.gear.bulkPut(backup.gear ?? []);
    await db.activities.bulkPut(backup.activities ?? []);
    await db.tracks.bulkPut(backup.tracks ?? []);
  });
  return {
    exercises: backup.exercises.length,
    routines: backup.routines.length,
    workouts: backup.workouts.length,
  };
}
