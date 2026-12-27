import type { Routine, Workout } from '../db/schema';
import { dayKey, weekStart } from './stats';
import { suggestRoutine } from './workout';

/** Rutina de cada día, de lunes (0) a domingo (6). null: descanso. */
export type WeekPlan = (string | null)[];

export const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const DAY_LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export const weekdayIndex = (d: Date): number => (d.getDay() + 6) % 7;

/** El plan limpio: siempre 7 días y sin rutinas que ya no existen. null si no hay nada planificado. */
export function normalizePlan(raw: unknown, routines: Routine[]): WeekPlan | null {
  if (!Array.isArray(raw)) return null;
  const ids = new Set(routines.map((r) => r.id));
  const plan = Array.from({ length: 7 }, (_, i) => (typeof raw[i] === 'string' && ids.has(raw[i]) ? (raw[i] as string) : null));
  return plan.some((x) => x !== null) ? plan : null;
}

export interface PlannedDay {
  day: number;
  routine: Routine;
}

export type Today =
  /** Toca esta rutina. `planned`: viene del plan semanal; si no, es una sugerencia. */
  | { kind: 'routine'; routine: Routine; planned: boolean }
  /** Hoy ya se ha entrenado, con esta rutina. */
  | { kind: 'done'; routine: Routine; next?: PlannedDay }
  /** Día de descanso según el plan. */
  | { kind: 'rest'; missed?: PlannedDay; next?: PlannedDay }
  | { kind: 'none' };

/** Qué toca hoy, según el plan semanal o, si no hay, según lo que lleva más tiempo sin hacerse. */
export function todayPlan(plan: WeekPlan | null, routines: Routine[], workouts: Workout[], now = new Date()): Today {
  const byId = new Map(routines.map((r) => [r.id, r]));
  // Quien ya ha entrenado hoy ha terminado, tocara esa rutina o no.
  const trained = workouts
    .filter((w) => w.status === 'done' && w.routineId && byId.has(w.routineId) && dayKey(new Date(w.startedAt)) === dayKey(now))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (!plan) {
    if (trained) return { kind: 'done', routine: byId.get(trained.routineId!)! };
    const routine = suggestRoutine(routines, workouts);
    return routine ? { kind: 'routine', routine, planned: false } : { kind: 'none' };
  }
  const day = weekdayIndex(now);
  const routineOn = (d: number) => {
    const id = plan[d % 7];
    return id ? byId.get(id) : undefined;
  };
  const upcoming = (): PlannedDay | undefined => {
    for (let k = 1; k <= 7; k++) {
      const routine = routineOn(day + k);
      if (routine) return { day: (day + k) % 7, routine };
    }
    return undefined;
  };
  if (trained) return { kind: 'done', routine: byId.get(trained.routineId!)!, next: upcoming() };
  const routine = routineOn(day);
  if (routine) return { kind: 'routine', routine, planned: true };

  // Descanso: ¿quedó algo de esta semana sin hacer? Se cuentan las veces que tocaba cada rutina.
  const start = weekStart(now).getTime();
  const doneThisWeek = new Map<string, number>();
  for (const w of workouts) {
    if (w.status !== 'done' || !w.routineId || Date.parse(w.startedAt) < start) continue;
    doneThisWeek.set(w.routineId, (doneThisWeek.get(w.routineId) ?? 0) + 1);
  }
  let missed: PlannedDay | undefined;
  for (let d = 0; d < day; d++) {
    const r = routineOn(d);
    if (!r) continue;
    const left = doneThisWeek.get(r.id) ?? 0;
    if (left > 0) doneThisWeek.set(r.id, left - 1);
    else missed ??= { day: d, routine: r };
  }
  return { kind: 'rest', missed, next: upcoming() };
}
