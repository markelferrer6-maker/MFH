import type { Exercise, Workout } from '../db/schema';
import { exerciseSessions, metricValue, recordKindsFor, weekStart, workoutSetCount, workoutVolume, type CardioDay } from './stats';

/** Logros: se calculan del historial cada vez, no se guardan. Corregir un entreno los corrige. */
export type AchievementId = 'workouts' | 'streak' | 'volume' | 'sets' | 'records' | 'distance';

export interface Achievement {
  id: AchievementId;
  /** Toneladas en `volume`, kilómetros en `distance`, semanas en `streak`. */
  value: number;
  levels: number[];
  /** Cuántos niveles se han superado. */
  level: number;
  /** El siguiente objetivo; undefined si están todos. */
  next?: number;
}

const LEVELS: Record<AchievementId, number[]> = {
  workouts: [1, 10, 25, 50, 100, 200, 365, 500, 1000],
  streak: [2, 4, 8, 12, 26, 52, 104],
  volume: [10, 50, 100, 250, 500, 1000, 2500, 5000],
  sets: [100, 500, 1000, 2500, 5000, 10_000, 25_000],
  records: [1, 10, 25, 50, 100, 250, 500],
  distance: [5, 25, 50, 100, 250, 500, 1000, 2500],
};

/** La racha más larga de semanas seguidas con algún entreno o cardio. */
export function bestWeekStreak(workouts: Workout[], cardio: CardioDay[] = []): number {
  const starts = [...workouts.filter((w) => w.status === 'done'), ...cardio].map((x) => weekStart(new Date(x.startedAt)).getTime());
  let best = 0;
  let run = 0;
  let previous: number | undefined;
  for (const t of [...new Set(starts)].sort((a, b) => a - b)) {
    // Redondeado: con el cambio de hora una semana no dura exactamente 7 × 24 h.
    run = previous !== undefined && Math.round((t - previous) / (7 * 86_400_000)) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = t;
  }
  return best;
}

/** Veces que se ha superado una marca propia. La primera vez de un ejercicio no cuenta. */
export function countRecords(workouts: Workout[], exercises: Map<string, Exercise>): number {
  // Solo los entrenos de cada ejercicio, para no recorrer todo el historial por cada uno.
  const byExercise = new Map<string, Set<Workout>>();
  for (const w of workouts) {
    for (const e of w.exercises) {
      const list = byExercise.get(e.exerciseId) ?? new Set();
      byExercise.set(e.exerciseId, list.add(w));
    }
  }
  let n = 0;
  for (const [id, list] of byExercise) {
    const type = exercises.get(id)?.type;
    if (!type) continue;
    const sessions = exerciseSessions([...list], id);
    for (const kind of recordKindsFor(type)) {
      let best = 0;
      for (const s of sessions) {
        const value = metricValue(kind, s);
        if (value <= best) continue;
        if (best > 0) n++;
        best = value;
      }
    }
  }
  return n;
}

export function achievements(workouts: Workout[], exercises: Map<string, Exercise>, cardio: CardioDay[] = []): Achievement[] {
  const done = workouts.filter((w) => w.status === 'done');
  const values: Record<AchievementId, number> = {
    workouts: done.length,
    streak: bestWeekStreak(done, cardio),
    volume: done.reduce((sum, w) => sum + workoutVolume(w), 0) / 1000,
    sets: done.reduce((sum, w) => sum + workoutSetCount(w), 0),
    records: countRecords(done, exercises),
    distance: cardio.reduce((sum, a) => sum + a.distanceM, 0) / 1000,
  };
  return (Object.keys(LEVELS) as AchievementId[]).map((id) => {
    const levels = LEVELS[id];
    const level = levels.filter((l) => values[id] >= l).length;
    return { id, value: values[id], levels, level, next: levels[level] };
  });
}

/** Los logros que han subido de nivel entre dos momentos. */
export function newLevels(before: Achievement[], after: Achievement[]): Achievement[] {
  return after.filter((a) => a.level > (before.find((b) => b.id === a.id)?.level ?? 0));
}
