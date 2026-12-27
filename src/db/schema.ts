/** Tipos de datos de la app. Todo se guarda en IndexedDB, en el dispositivo. */

export type ExerciseType = 'weight_reps' | 'reps' | 'duration' | 'distance_duration';
export type SetType = 'normal' | 'warmup' | 'dropset' | 'failure';
export type SetField = 'weightKg' | 'reps' | 'durationSec' | 'distanceM';

/** Qué campos se registran en cada tipo de ejercicio. */
export const TYPE_FIELDS: Record<ExerciseType, SetField[]> = {
  weight_reps: ['weightKg', 'reps'],
  reps: ['reps'],
  duration: ['durationSec'],
  distance_duration: ['distanceM', 'durationSec'],
};

export const TYPE_LABELS: Record<ExerciseType, string> = {
  weight_reps: 'Peso y repeticiones',
  reps: 'Solo repeticiones',
  duration: 'Duración',
  distance_duration: 'Distancia y duración',
};

export const FIELD_LABELS: Record<SetField, string> = {
  weightKg: 'kg',
  reps: 'Reps',
  durationSec: 'Seg',
  distanceM: 'm',
};

export const SET_TYPE_LABELS: Record<SetType, string> = {
  normal: 'Normal',
  warmup: 'Calentamiento',
  dropset: 'Drop set',
  failure: 'Al fallo',
};

export const MUSCLES = [
  'Pecho',
  'Dorsales',
  'Espalda alta',
  'Trapecios',
  'Lumbares',
  'Hombros',
  'Bíceps',
  'Tríceps',
  'Antebrazos',
  'Cuádriceps',
  'Isquios',
  'Glúteos',
  'Abductores',
  'Aductores',
  'Gemelos',
  'Abdominales',
  'Cuello',
  'Cuerpo completo',
  'Cardio',
  'Otro',
] as const;

export interface Exercise {
  id: string;
  name: string;
  muscle: string;
  type: ExerciseType;
  /** Id de la plantilla de Hevy de la que se importó, si viene de allí. */
  hevyTemplateId?: string;
  /** Id en el catálogo de máquinas de la app (src/data/catalog.json), si se añadió desde allí. */
  catalogId?: string;
  custom?: boolean;
}

export interface SetValues {
  weightKg?: number;
  reps?: number;
  durationSec?: number;
  distanceM?: number;
}

export interface PlannedSet extends SetValues {
  type: SetType;
}

export interface WorkoutSet extends PlannedSet {
  rpe?: number;
  done: boolean;
  /** Valores sugeridos (última vez o rutina). Se usan al marcar la serie sin escribir nada. */
  hint?: SetValues;
  /** Lo que se hizo la última vez en esta misma serie; solo informativo. */
  prev?: SetValues & { rpe?: number };
  /** Solo en un entreno en curso: posición de esta serie en la rutina. Las añadidas hoy no la tienen. */
  plan?: number;
  /** El peso que se sugería antes de adaptarlo al usado hoy en una serie anterior (null: ninguno). */
  plannedKg?: number | null;
  /** La sugerencia es una copia de la serie anterior hecha hoy. */
  carried?: boolean;
}

/**
 * Doble progresión: se trabaja en un rango de repeticiones; al llegar al tope en una
 * serie, la siguiente vez se sube el peso `increment` kg y se vuelve al mínimo.
 */
export interface Progression {
  repMin: number;
  repMax: number;
  increment: number;
  /**
   * Punto de partida fijado a mano o por el entrenador: vale para la primera sesión posterior
   * a `at`; desde entonces vuelve a mandar lo que se haya hecho.
   */
  start?: { at: string; weightKg?: number; reps: number };
}

export type MeasureKind = 'weight' | 'fat' | 'waist' | 'chest' | 'arm' | 'thigh' | 'hips';

export const MEASURES: Record<MeasureKind, { label: string; unit: string }> = {
  weight: { label: 'Peso corporal', unit: 'kg' },
  fat: { label: 'Grasa corporal', unit: '%' },
  waist: { label: 'Cintura', unit: 'cm' },
  chest: { label: 'Pecho', unit: 'cm' },
  arm: { label: 'Brazo', unit: 'cm' },
  thigh: { label: 'Muslo', unit: 'cm' },
  hips: { label: 'Cadera', unit: 'cm' },
};

export interface Measurement {
  id: string;
  kind: MeasureKind;
  /** Fecha y hora en ISO 8601. */
  date: string;
  value: number;
}

interface ExerciseSlot {
  exerciseId: string;
  notes?: string;
  restSeconds: number;
  /** undefined: progresión automática por defecto; null: desactivada para este ejercicio. */
  progression?: Progression | null;
  /** Los ejercicios consecutivos con el mismo número forman una superserie. */
  supersetId?: number;
}

export interface RoutineExercise extends ExerciseSlot {
  sets: PlannedSet[];
}

export interface WorkoutExercise extends ExerciseSlot {
  /** Solo en un entreno en curso: posición del ejercicio en la rutina (`Workout.base`). */
  slot?: number;
  /** Solo en un entreno en curso: posición del ejercicio de la rutina al que sustituye hoy. */
  insteadOf?: number;
  sets: WorkoutSet[];
}

export interface Routine {
  id: string;
  name: string;
  order: number;
  exercises: RoutineExercise[];
  updatedAt: string;
}

export interface Workout {
  id: string;
  routineId?: string;
  name: string;
  /** Fechas en ISO 8601. */
  startedAt: string;
  finishedAt?: string;
  status: 'active' | 'done';
  /** Solo en un entreno en curso: cuándo se marcó la última serie, por si se olvida terminarlo. */
  lastSetAt?: string;
  /** Solo en un entreno en curso: la rutina tal como estaba al empezar, para saber qué se ha cambiado hoy. */
  base?: RoutineExercise[];
  notes?: string;
  exercises: WorkoutExercise[];
}

/* ---------- Cardio ---------- */

export type Sport = 'run' | 'ride' | 'walk' | 'hike' | 'other';

/** `pace`: el ritmo se muestra en min/km; si no, velocidad en km/h. */
export const SPORTS: Record<Sport, { label: string; verb: string; pace: boolean }> = {
  run: { label: 'Carrera', verb: 'Correr', pace: true },
  ride: { label: 'Bici', verb: 'Bici', pace: false },
  walk: { label: 'Caminata', verb: 'Caminar', pace: true },
  hike: { label: 'Senderismo', verb: 'Senderismo', pace: true },
  other: { label: 'Otra actividad', verb: 'Otro', pace: true },
};

export interface Split {
  /** Número de kilómetro, empezando en 1. El último puede ser parcial. */
  km: number;
  distanceM: number;
  /** Tiempo en movimiento del parcial, en segundos. */
  sec: number;
  elevGainM?: number;
  avgHr?: number;
}

export interface BestEffort {
  distanceM: number;
  /** Mejor tiempo transcurrido sobre esa distancia dentro de la actividad. */
  sec: number;
}

export interface Activity {
  id: string;
  sport: Sport;
  name: string;
  startedAt: string;
  elapsedSec: number;
  movingSec: number;
  distanceM: number;
  elevGainM?: number;
  avgHr?: number;
  maxHr?: number;
  avgCadence?: number;
  gearId?: string;
  notes?: string;
  source: 'gpx' | 'tcx';
  splits: Split[];
  bests: BestEffort[];
}

/** Recorrido simplificado de una actividad; `id` es el de la actividad. Vectores paralelos. */
export interface Track {
  id: string;
  /** Segundos desde el inicio. */
  t: number[];
  lat: number[];
  lon: number[];
  /** Distancia acumulada en metros. */
  d: number[];
  ele?: number[];
  hr?: number[];
}

export type GearKind = 'shoes' | 'bike' | 'other';

export const GEAR_KINDS: Record<GearKind, string> = { shoes: 'Zapatillas', bike: 'Bici', other: 'Otro' };

export interface Gear {
  id: string;
  name: string;
  kind: GearKind;
  /** Kilómetros que ya tenía antes de registrarlo en la app. */
  baseKm?: number;
  retired?: boolean;
}

/** Copia automática guardada en el propio dispositivo. */
export interface Snapshot {
  /** Día ("2026-12-27"), o "antes-de-…" para las que se hacen antes de sobrescribir datos. */
  id: string;
  createdAt: string;
  /** La copia en JSON. Las diarias no llevan los recorridos de cardio. */
  data: string;
  workouts: number;
  routines: number;
}

export interface Setting {
  key: string;
  value: unknown;
}

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
