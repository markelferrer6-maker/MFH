import { groupsOf, isAssisted, MAIN_GROUPS, movementOf, type Group } from '../data/movements';
import type { Activity, Exercise, Progression, Routine, Workout, WorkoutExercise } from '../db/schema';
import type { Today, WeekPlan } from './plan';
import type { Goal } from './program';
import {
  countedSets,
  dayKey,
  daysSinceMuscle,
  detectNewRecords,
  epley,
  exerciseSessions,
  sessionsWithoutProgress,
  sinceRestart,
  STALL_SESSIONS,
  weekStart,
  weekStreak,
  workoutVolume,
  type SessionStat,
} from './stats';

/**
 * El entrenador: reglas sobre los datos del propio usuario, sin conexión ni inteligencia
 * artificial. Cada consejo dice en qué números se basa. Las cifras con fuente son:
 *  - OMS (2020): fuerza con los grandes grupos 2 o más días por semana; 150-300 min
 *    semanales de actividad aeróbica moderada, o la mitad si es intensa.
 *  - ACSM (2026): los grandes grupos al menos 2 veces por semana; unas 10 series semanales
 *    por músculo si se busca ganar músculo.
 * El resto (bajar un 10 %, los días de parón…) es criterio de la app y se dice al usuario.
 */
export type Pose = 'hola' | 'explica' | 'celebra' | 'piensa' | 'avisa' | 'descansa';

export type CoachAction =
  | { kind: 'start'; routineId: string; label: string }
  /** La próxima vez, este ejercicio empieza con este peso. */
  | { kind: 'reset'; exerciseId: string; weightKg: number; reps: number; label: string }
  | { kind: 'open'; path: string; label: string };

export interface Tip {
  /** Estable: al descartar un consejo se recuerda por su id. */
  id: string;
  tone: 'alert' | 'info' | 'good';
  pose: Pose;
  title: string;
  text: string;
  /** Los datos en los que se basa. */
  why?: string;
  source?: string;
  actions: CoachAction[];
}

export interface CoachInput {
  workouts: Workout[];
  exercises: Map<string, Exercise>;
  routines: Routine[];
  activities: Activity[];
  plan: WeekPlan | null;
  today: Today;
  goal: Goal;
  now?: Date;
}

const DAY_MS = 86_400_000;
const comma = (n: number): string => String(Math.round(n * 100) / 100).replace('.', ',');
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const listOf = (xs: string[]): string => {
  const last = xs.at(-1) ?? '';
  // «y» pasa a «e» delante de i- o hi- (pecho e isquios), salvo hie- (hielo).
  return xs.length < 2 ? last : `${xs.slice(0, -1).join(', ')} ${/^(i|hi(?!e))/i.test(last) ? 'e' : 'y'} ${last}`;
};
const midnight = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (iso: string, now: Date): number => Math.round((midnight(now) - midnight(new Date(iso))) / DAY_MS);

export const SOURCE_WHO = 'OMS, guía de actividad física (2020)';
export const SOURCE_ACSM = 'ACSM, guía de fuerza (2026)';
export const SOURCE_OWN = 'Orientativo: criterio de la app';

/** Con menos historial que esto no se juzga el reparto de la semana. */
export const MIN_HISTORY_DAYS = 14;
const LOOKBACK_DAYS = 28;
const PAUSE_DAYS = 10;

const doneBefore = (workouts: Workout[], now: Date): Workout[] =>
  workouts.filter((w) => w.status === 'done' && Date.parse(w.startedAt) <= now.getTime()).sort((a, b) => a.startedAt.localeCompare(b.startedAt));

/* ---------- Reparto semanal por grupo ---------- */

export interface GroupLoad {
  group: Group;
  /** Días por semana en los que se trabaja, de media. */
  days: number;
  /** Series semanales en las que es el músculo principal, de media. */
  sets: number;
}

/** Media de las últimas 4 semanas (o de las que haya). undefined si hay menos de dos. */
export function groupLoads(workouts: Workout[], exercises: Map<string, Exercise>, now = new Date()): { loads: GroupLoad[]; perWeek: number } | undefined {
  const all = doneBefore(workouts, now);
  // Tras unas vacaciones se empieza a contar de nuevo: si no, la media solo diría que las hubo.
  const back = all.findLastIndex((w, i) => i > 0 && Date.parse(w.startedAt) - Date.parse(all[i - 1].startedAt) >= PAUSE_DAYS * DAY_MS);
  const done = all.slice(Math.max(0, back));
  if (done.length === 0) return undefined;
  const span = daysAgo(done[0].startedAt, now) + 1;
  if (span < MIN_HISTORY_DAYS) return undefined;
  const window = Math.min(LOOKBACK_DAYS, span);
  const days = new Map<Group, Set<string>>();
  const sets = new Map<Group, number>();
  let sessions = 0;
  for (const w of done) {
    if (daysAgo(w.startedAt, now) >= window) continue;
    sessions++;
    for (const e of w.exercises) {
      const exercise = exercises.get(e.exerciseId);
      const n = countedSets(e.sets).length;
      if (!exercise || n === 0) continue;
      const groups = groupsOf(exercise);
      for (const g of groups) days.set(g, (days.get(g) ?? new Set()).add(dayKey(new Date(w.startedAt))));
      if (groups[0]) sets.set(groups[0], (sets.get(groups[0]) ?? 0) + n);
    }
  }
  const weeks = window / 7;
  return {
    loads: MAIN_GROUPS.map((group) => ({ group, days: (days.get(group)?.size ?? 0) / weeks, sets: (sets.get(group) ?? 0) / weeks })),
    perWeek: sessions / weeks,
  };
}

/** Por debajo de esto se considera que un grupo no llega a dos días por semana (se perdona alguna semana suelta). */
const LOW_DAYS = 1.75;

/* ---------- Ejercicios que no avanzan ---------- */

const PLATE_STEP = 2.5;
const floorTo = (kg: number, step: number): number => Math.round(Math.floor(kg / step + 1e-9) * step * 100) / 100;

export interface ExerciseIssue {
  exercise: Exercise;
  kind: 'heavy' | 'stall';
  /** Sesiones seguidas con el problema. */
  sessions: number;
  weightKg: number;
  /** Peso y repeticiones que se proponen; undefined si no hay nada que bajar. */
  suggest?: { weightKg: number; reps: number };
  repMin?: number;
}

const setsBelow = (s: SessionStat, repMin: number): boolean => {
  const low = s.sets.filter((x) => (x.reps ?? 0) < repMin).length;
  return low * 2 >= s.sets.length;
};

/** Ejercicios de las últimas 3 semanas con el peso demasiado alto o sin mejorar. */
export function exerciseIssues(workouts: Workout[], exercises: Map<string, Exercise>, routines: Routine[], now = new Date()): ExerciseIssue[] {
  const done = doneBefore(workouts, now);
  const recent = new Set(done.filter((w) => daysAgo(w.startedAt, now) <= 21).flatMap((w) => w.exercises.map((e) => e.exerciseId)));
  // Tras bajar el peso a propósito, solo cuenta lo que se haga desde entonces.
  const resetAt = new Map<string, string>();
  for (const r of routines) {
    for (const e of r.exercises) {
      const at = e.progression?.start?.at;
      if (at && at > (resetAt.get(e.exerciseId) ?? '')) resetAt.set(e.exerciseId, at);
    }
  }
  const out: ExerciseIssue[] = [];
  for (const id of recent) {
    const exercise = exercises.get(id);
    if (!exercise || (exercise.type !== 'weight_reps' && exercise.type !== 'reps') || isAssisted(exercise)) continue;
    const reset = resetAt.get(id) ?? '';
    const sessions = sinceRestart(exerciseSessions(done, id).filter((s) => s.date >= reset));
    const last = sessions.at(-1);
    if (!last) continue;
    const { progression } = last;
    const step = progression?.increment ?? PLATE_STEP;

    if (exercise.type === 'weight_reps' && progression && last.bestWeight > 0) {
      let heavy = 0;
      for (const s of [...sessions].reverse()) {
        // Con otro rango se buscaba otra cosa: esas sesiones no son fallos.
        if (s.progression?.repMin !== progression.repMin || !setsBelow(s, progression.repMin)) break;
        heavy++;
      }
      if (heavy >= 2) {
        const max = Math.max(...last.sets.map((s) => epley(s.weightKg, s.reps)));
        const target = Math.min(floorTo(max / (1 + (progression.repMin + 1) / 30), step), floorTo(last.bestWeight - 0.01, step));
        out.push({
          exercise,
          kind: 'heavy',
          sessions: heavy,
          weightKg: last.bestWeight,
          repMin: progression.repMin,
          suggest: target > 0 ? { weightKg: target, reps: progression.repMin } : undefined,
        });
        continue;
      }
    }
    const stalled = sessionsWithoutProgress(sessions, exercise.type);
    if (stalled < STALL_SESSIONS) continue;
    const lighter = floorTo(last.bestWeight * 0.9, step);
    const reps = progression?.repMin ?? last.bestWeightReps;
    out.push({
      exercise,
      kind: 'stall',
      sessions: stalled,
      weightKg: last.bestWeight,
      suggest: exercise.type === 'weight_reps' && lighter > 0 && lighter < last.bestWeight && reps > 0 ? { weightKg: lighter, reps } : undefined,
    });
  }
  return out.sort((a, b) => Number(b.kind === 'heavy') - Number(a.kind === 'heavy') || b.sessions - a.sessions);
}

/** Ese mismo esfuerzo, pasado al rango de repeticiones de cada rutina. */
export function resetFor(p: Progression, weightKg: number, reps: number): { weightKg: number; reps: number } {
  if (p.repMin === reps) return { weightKg, reps };
  const kg = floorTo(epley(weightKg, reps) / (1 + p.repMin / 30), p.increment);
  return { weightKg: Math.max(kg, p.increment), reps: p.repMin };
}

function issueTip(i: ExerciseIssue, routines: Routine[]): Tip {
  const { name, id } = i.exercise;
  const routine = routines.find((r) => r.exercises.some((e) => e.exerciseId === id));
  // El punto de partida se guarda en la rutina: sin ella, o sin progresión, no hay dónde.
  const adjustable = routines.some((r) => r.exercises.some((e) => e.exerciseId === id && e.progression));
  const actions: CoachAction[] = [
    ...(i.suggest && adjustable
      ? [{ kind: 'reset' as const, exerciseId: id, ...i.suggest, label: `Bajar a ${comma(i.suggest.weightKg)} kg` }]
      : []),
    ...(i.kind === 'stall' && routine ? [{ kind: 'open' as const, path: `/routine/${routine.id}`, label: 'Editar la rutina' }] : []),
    { kind: 'open', path: `/exercise/${id}`, label: 'Ver progreso' },
  ];
  if (i.kind === 'heavy') {
    return {
      id: `heavy:${id}`,
      tone: 'alert',
      pose: 'avisa',
      title: `Vas muy cargado en ${name}`,
      text: `No llegas a tus repeticiones. Baja un poco, haz las ${i.repMin} limpias y vuelve a subir desde ahí.`,
      why: `En las últimas ${i.sessions} sesiones, la mitad o más de las series se quedó por debajo de ${i.repMin} repeticiones, con ${comma(i.weightKg)} kg.`,
      source: SOURCE_OWN,
      actions,
    };
  }
  return {
    id: `stall:${id}`,
    tone: 'alert',
    pose: 'piensa',
    title: `No avanzas en ${name}`,
    text: i.suggest
      ? 'Prueba a bajar un 10 % y remontar poco a poco. Si ya lo has hecho, cambia el rango de repeticiones o el ejercicio.'
      : 'Prueba a añadir una serie, descansar más entre ellas o cambiar a un ejercicio parecido.',
    why: `Llevas ${i.sessions} sesiones seguidas sin superar tu mejor marca${i.weightKg > 0 ? `. La última fue con ${comma(i.weightKg)} kg` : ''}.`,
    source: SOURCE_OWN,
    actions,
  };
}

/* ---------- La semana ---------- */

export interface WeekPace {
  /** Días entrenados esta semana. */
  done: number;
  target: number;
  /** El objetivo sale del plan semanal; si no, de lo que se suele hacer. */
  planned: boolean;
  /** Días que quedan, contando hoy si aún no se ha entrenado. */
  left: number;
  trainedToday: boolean;
}

export function weekPace(workouts: Workout[], plan: WeekPlan | null, now = new Date()): WeekPace | undefined {
  const done = doneBefore(workouts, now);
  if (done.length === 0) return undefined;
  const start = weekStart(now);
  const thisWeek = new Set(done.filter((w) => Date.parse(w.startedAt) >= start.getTime()).map((w) => dayKey(new Date(w.startedAt))));
  let target = plan?.filter((x) => x !== null).length ?? 0;
  const planned = target > 0;
  if (!planned) {
    // Lo habitual: media de las 4 semanas anteriores, si las hay.
    const from = new Date(start.getFullYear(), start.getMonth(), start.getDate() - LOOKBACK_DAYS).getTime();
    if (Date.parse(done[0].startedAt) > from) return undefined;
    const days = new Set(
      done.filter((w) => Date.parse(w.startedAt) >= from && Date.parse(w.startedAt) < start.getTime()).map((w) => dayKey(new Date(w.startedAt))),
    );
    target = Math.round(days.size / 4);
    if (target === 0) return undefined;
  }
  const trainedToday = thisWeek.has(dayKey(now));
  const weekday = (now.getDay() + 6) % 7;
  return { done: thisWeek.size, target, planned, left: 7 - weekday - (trainedToday ? 1 : 0), trainedToday };
}

function weekTip(pace: WeekPace, today: Today): Tip | undefined {
  const missing = pace.target - pace.done;
  const goal = pace.planned ? 'tu plan' : 'lo que sueles hacer';
  const why = `Esta semana: ${pace.done} de ${plural(pace.target, 'día', 'días')} (${goal}).`;
  if (missing <= 0) {
    return {
      id: 'week-done',
      tone: 'good',
      pose: 'celebra',
      title: 'Semana cumplida',
      text: 'Has hecho todo lo que tocaba. Lo que venga ahora es extra; descansar también cuenta.',
      why,
      actions: [],
    };
  }
  if (pace.trainedToday || missing < pace.left) return undefined;
  const start: CoachAction[] =
    today.kind === 'routine'
      ? [{ kind: 'start', routineId: today.routine.id, label: `Empezar ${today.routine.name}` }]
      : today.kind === 'rest' && today.missed
        ? [{ kind: 'start', routineId: today.missed.routine.id, label: `Empezar ${today.missed.routine.name}` }]
        : [];
  return {
    id: 'week-pace',
    tone: 'info',
    pose: 'explica',
    title: missing === pace.left ? 'Hoy conviene entrenar' : 'Aún puedes salvar la semana',
    text:
      missing === pace.left
        ? `Te ${missing === 1 ? 'queda' : 'quedan'} ${plural(missing, 'sesión', 'sesiones')} y ${plural(pace.left, 'día', 'días')}. Mejor una sesión corta que ninguna.`
        : 'No da tiempo a todo, y no pasa nada: una sesión más esta semana ya suma.',
    why,
    actions: start,
  };
}

/* ---------- Consejos ---------- */

export function coachTips(input: CoachInput): Tip[] {
  const { exercises, routines, activities, plan, today, goal } = input;
  const now = input.now ?? new Date();
  const done = doneBefore(input.workouts, now);
  const last = done.at(-1);

  if (!last) {
    return [
      {
        id: 'welcome',
        tone: 'info',
        pose: 'hola',
        title: 'Empezamos cuando quieras',
        text:
          routines.length > 0
            ? 'Haz tu primer entreno y empezaré a darte consejos con tus propios números.'
            : 'Dime cuántos días puedes entrenar y te preparo un programa completo.',
        actions: routines.length > 0 ? [{ kind: 'start', routineId: routines[0].id, label: `Empezar ${routines[0].name}` }] : [{ kind: 'open', path: '/program', label: 'Crear mi programa' }],
      },
    ];
  }

  const tips: Tip[] = [];
  const gap = daysAgo(last.startedAt, now);
  if (gap >= 7) {
    const suggested = today.kind === 'routine' ? today.routine : today.kind === 'rest' ? today.missed?.routine : undefined;
    tips.push({
      id: 'comeback',
      tone: 'info',
      pose: 'hola',
      title: 'Volvemos poco a poco',
      text:
        gap >= 14
          ? 'Después de un parón así, empieza con algo menos de peso y quédate con ganas de más. En un par de sesiones estarás donde lo dejaste o cerca.'
          : 'Una sesión corta hoy vale más que la perfecta mañana. ¿Vamos?',
      why: `Tu último entreno de fuerza fue hace ${gap} días.`,
      source: gap >= 14 ? SOURCE_OWN : undefined,
      actions: suggested ? [{ kind: 'start', routineId: suggested.id, label: `Empezar ${suggested.name}` }] : [],
    });
  }

  const pace = weekPace(done, plan, now);
  const week = pace && weekTip(pace, today);
  if (week?.id === 'week-pace' && gap < 7) tips.push(week);

  const issues = exerciseIssues(done, exercises, routines, now);
  tips.push(...issues.slice(0, 3).map((i) => issueTip(i, routines)));

  const measured = gap < 7 ? groupLoads(done, exercises, now) : undefined;
  const loads = measured?.loads;
  // Con menos de dos entrenos por semana no hay reparto que valga: faltan días.
  const fewDays = measured !== undefined && measured.perWeek < LOW_DAYS;
  const low = (loads ?? []).filter((l) => l.days < LOW_DAYS).sort((a, b) => a.days - b.days);
  if (fewDays) {
    tips.push({
      id: 'days',
      tone: 'info',
      pose: 'explica',
      title: 'Un día más a la semana',
      text: 'Con dos entrenos de cuerpo entero por semana ya cumples lo recomendado. Pueden ser cortos.',
      why: `Media reciente: ${comma(Math.round(measured.perWeek * 10) / 10)} entrenos de fuerza por semana. Lo recomendado es trabajar cada grupo grande 2 o más días.`,
      source: `${SOURCE_WHO} y ${SOURCE_ACSM}`,
      actions: [{ kind: 'open', path: '/plan', label: 'Planificar la semana' }],
    });
  } else if (low.length > 0) {
    const names = low.map((l) => l.group.toLowerCase());
    const most = low.length >= 4;
    // Si alguna rutina ya cubre lo que falta, basta con hacerla más.
    const covers = (r: Routine) => {
      const worked = new Set(r.exercises.flatMap((e) => groupsOf(exercises.get(e.exerciseId) ?? { id: '', name: '', muscle: '', type: 'reps' })));
      return low.every((l) => worked.has(l.group));
    };
    const best = most ? undefined : routines.find(covers);
    tips.push({
      id: 'frequency',
      tone: 'info',
      pose: 'explica',
      title: most ? 'Reparte mejor la semana' : `Te falta trabajo de ${listOf(names)}`,
      text: most
        ? 'Casi todos tus músculos se quedan en menos de dos días por semana. Con las mismas sesiones, un programa que mezcle más grupos cada día lo arregla.'
        : best
          ? `Haz ${best.name} más a menudo: ahí lo trabajas.`
          : 'Añade un ejercicio de esa zona a otra de tus rutinas, o te preparo un programa que lo cubra.',
      why: `Días por semana, de media: ${low.map((l) => `${l.group} ${comma(Math.round(l.days * 10) / 10)}`).join(' · ')}. Lo recomendado son 2 o más.`,
      source: `${SOURCE_WHO} y ${SOURCE_ACSM}`,
      actions: best
        ? [{ kind: 'start', routineId: best.id, label: `Empezar ${best.name}` }]
        : [{ kind: 'open', path: '/program', label: 'Crear programa' }],
    });
  }
  if (goal === 'muscle' && loads && !fewDays) {
    // Con dos días por semana, diez series por músculo no caben en una sesión razonable.
    const enough = measured!.perWeek < 2.5 ? 6 : 7.5;
    const few = loads.filter((l) => l.group !== 'Hombros' && l.days >= LOW_DAYS && l.sets < enough).sort((a, b) => a.sets - b.sets);
    if (few.length > 0) {
      tips.push({
        id: 'volume',
        tone: 'info',
        pose: 'explica',
        title: `Pocas series de ${listOf(few.map((l) => l.group.toLowerCase()))}`,
        text: 'Para ganar músculo ayuda hacer unas 10 series por semana. Añade una serie a los ejercicios que ya haces.',
        why: `Series semanales, de media: ${few.map((l) => `${l.group} ${comma(Math.round(l.sets * 10) / 10)}`).join(' · ')}.`,
        source: SOURCE_ACSM,
        actions: [{ kind: 'open', path: '/progress', label: 'Ver series por músculo' }],
      });
    }
  }

  const cardio = cardioMinutes(activities, done, exercises, now);
  if ((goal === 'health' || goal === 'fat') && cardio !== undefined && cardio < 150) {
    tips.push({
      id: 'cardio',
      tone: 'info',
      pose: 'explica',
      title: 'Un poco más de cardio',
      text: 'Caminar rápido también cuenta. Si es intenso, como correr fuerte, vale con la mitad de minutos.',
      why: `Media reciente: ${Math.round(cardio)} min por semana apuntados en la app. Lo recomendado son 150–300 de intensidad moderada.`,
      source: SOURCE_WHO,
      actions: [],
    });
  }

  // Refuerzo: siempre al final, y solo con datos.
  const records = gap < 7 ? new Set(detectNewRecords(last, done, exercises).map((r) => r.exerciseId)) : new Set<string>();
  if (records.size > 0) {
    tips.push({
      id: `records:${last.id}`,
      tone: 'good',
      pose: 'celebra',
      title: records.size === 1 ? 'Récord en tu último entreno' : `${records.size} récords en tu último entreno`,
      text: `Marca nueva en ${listOf([...records].slice(0, 3).map((id) => exercises.get(id)?.name ?? 'un ejercicio'))}.`,
      actions: [{ kind: 'open', path: `/history/${last.id}`, label: 'Ver el entreno' }],
    });
  }
  if (week?.id === 'week-done') tips.push(week);
  const streak = weekStreak(done, now, activities);
  if (streak >= 3 && gap < 7) {
    tips.push({
      id: `streak:${streak}`,
      tone: 'good',
      pose: 'celebra',
      title: `${streak} semanas seguidas`,
      text: 'La constancia es lo que más pesa a largo plazo. Sigue así.',
      actions: [],
    });
  }
  if (tips.length === 0) {
    tips.push({
      id: 'ok',
      tone: 'good',
      pose: today.kind === 'rest' ? 'descansa' : 'hola',
      title: today.kind === 'rest' ? 'Hoy, a descansar' : 'Todo en orden',
      text: loads
        ? 'No veo nada que corregir. Sigue con lo que toca y ve subiendo cuando llegues al tope de repeticiones.'
        : 'Aún tengo pocos datos tuyos. Con un par de semanas de entrenos podré decirte más.',
      actions: [],
    });
  }
  return tips;
}

/** Minutos semanales de cardio, de media. undefined si se registra desde hace menos de dos semanas. */
export function cardioMinutes(activities: Activity[], workouts: Workout[], exercises: Map<string, Exercise>, now = new Date()): number | undefined {
  const sessions = activities.map((a) => ({ at: a.startedAt, sec: a.movingSec }));
  for (const w of workouts) {
    for (const e of w.exercises) {
      const exercise = exercises.get(e.exerciseId);
      if (!exercise || (exercise.muscle !== 'Cardio' && movementOf(exercise)?.pattern !== 'cardio')) continue;
      sessions.push({ at: w.startedAt, sec: countedSets(e.sets).reduce((n, s) => n + (s.durationSec ?? 0), 0) });
    }
  }
  const past = sessions.filter((s) => Date.parse(s.at) <= now.getTime());
  const recent = past.filter((s) => daysAgo(s.at, now) < LOOKBACK_DAYS);
  if (recent.length === 0) return undefined;
  const span = Math.max(...past.map((s) => daysAgo(s.at, now))) + 1;
  if (span < MIN_HISTORY_DAYS) return undefined;
  return recent.reduce((n, s) => n + s.sec, 0) / 60 / (Math.min(span, LOOKBACK_DAYS) / 7);
}

export const DISMISS_DAYS = 7;

/** Quita los consejos descartados hace menos de una semana. */
export function activeTips(tips: Tip[], dismissed: Record<string, string>, now = new Date()): Tip[] {
  return tips.filter((t) => {
    const at = dismissed[t.id];
    return !at || now.getTime() - Date.parse(at) >= DISMISS_DAYS * DAY_MS;
  });
}

/* ---------- Preguntas ---------- */

export type QuestionId = 'today' | 'progress' | 'missing' | 'stalled';
export const QUESTIONS: Record<QuestionId, string> = {
  today: '¿Qué hago hoy?',
  progress: '¿Cómo voy?',
  missing: '¿Qué me falta?',
  stalled: '¿Dónde estoy estancado?',
};

export interface Answer {
  pose: Pose;
  text: string;
  rows?: { label: string; value: string; good?: boolean }[];
  note?: string;
  actions: CoachAction[];
}

export function answer(id: QuestionId, input: CoachInput): Answer {
  const now = input.now ?? new Date();
  const done = doneBefore(input.workouts, now);
  if (id === 'today') return answerToday(input, done, now);
  if (done.length === 0) {
    return { pose: 'piensa', text: 'Todavía no hay entrenos guardados. Haz el primero y te lo cuento.', actions: [] };
  }
  if (id === 'progress') return answerProgress(input, done, now);
  if (id === 'missing') {
    const loads = groupLoads(done, input.exercises, now)?.loads;
    if (!loads) return { pose: 'piensa', text: 'Necesito un par de semanas de entrenos para ver cómo repartes el trabajo.', actions: [] };
    const low = loads.filter((l) => l.days < LOW_DAYS);
    return {
      pose: low.length > 0 ? 'explica' : 'celebra',
      text:
        low.length > 0
          ? `Lo recomendado es trabajar cada grupo grande 2 o más días por semana. Te ${low.length === 1 ? 'falta' : 'faltan'} ${listOf(low.map((l) => l.group.toLowerCase()))}.`
          : 'Todos los grupos grandes llegan a dos días por semana. Nada que añadir.',
      rows: loads.map((l) => ({ label: l.group, value: `${comma(Math.round(l.days * 10) / 10)} días · ${Math.round(l.sets)} series`, good: l.days >= LOW_DAYS })),
      note: 'Media semanal reciente (hasta 4 semanas). Los días cuentan también el trabajo indirecto (el press de pecho trabaja hombro); las series, solo el músculo principal.',
      actions: low.length > 0 ? [{ kind: 'open', path: '/program', label: 'Crear programa' }] : [],
    };
  }
  const issues = exerciseIssues(done, input.exercises, input.routines, now);
  if (issues.length === 0) return { pose: 'celebra', text: 'En ningún ejercicio reciente. Todo lo que haces sigue avanzando o es demasiado nuevo para saberlo.', actions: [] };
  return {
    pose: 'piensa',
    text: `${issues.length === 1 ? 'Hay un ejercicio que no avanza' : `Hay ${issues.length} ejercicios que no avanzan`}. Empieza por el primero; cambiarlo todo a la vez no deja ver qué funciona.`,
    rows: issues.slice(0, 6).map((i) => ({ label: i.exercise.name, value: i.kind === 'heavy' ? 'peso alto' : `${i.sessions} sesiones`, good: false })),
    actions: issueTip(issues[0], input.routines).actions,
  };
}

function answerToday(input: CoachInput, done: Workout[], now: Date): Answer {
  const { today, exercises } = input;
  if (today.kind === 'none') {
    const [first] = input.routines;
    if (first) {
      return { pose: 'hola', text: `Aún no has estrenado ninguna rutina. Yo empezaría por ${first.name}.`, actions: [{ kind: 'start', routineId: first.id, label: 'Empezar entreno' }] };
    }
    return { pose: 'hola', text: 'No tienes rutinas todavía. Te preparo un programa en un minuto.', actions: [{ kind: 'open', path: '/program', label: 'Crear mi programa' }] };
  }
  if (today.kind === 'done') {
    return { pose: 'descansa', text: `Ya has entrenado hoy (${today.routine.name}). Ahora, a comer y a descansar.`, actions: [] };
  }
  if (today.kind === 'rest') {
    return {
      pose: 'descansa',
      text: today.missed ? `Hoy es descanso, pero ${today.missed.routine.name} se quedó sin hacer esta semana. Si te apetece, es buen momento.` : 'Hoy toca descansar según tu plan. Un paseo es buena idea.',
      actions: today.missed ? [{ kind: 'start', routineId: today.missed.routine.id, label: `Empezar ${today.missed.routine.name}` }] : [],
    };
  }
  const { routine } = today;
  const since = daysSinceMuscle(done, exercises, now);
  const muscles = [...new Set(routine.exercises.flatMap((e) => exercises.get(e.exerciseId)?.muscle ?? []))];
  const fresh = muscles.filter((m) => (since.get(m) ?? 99) <= 1 && m !== 'Cardio' && m !== 'Abdominales');
  return {
    pose: 'explica',
    text: `${today.planned ? 'Toca' : 'Yo haría'} ${routine.name}${today.planned ? ', según tu plan' : ': es la que más tiempo llevas sin hacer'}.`,
    note: fresh.length > 0 ? `Trabajaste ${listOf(fresh.map((m) => m.toLowerCase()))} ayer u hoy. Si lo notas cargado, cambia el orden de la semana.` : undefined,
    actions: [{ kind: 'start', routineId: routine.id, label: 'Empezar entreno' }],
  };
}

function answerProgress(input: CoachInput, done: Workout[], now: Date): Answer {
  const inWindow = (from: number, to: number) =>
    done.filter((w) => {
      const d = daysAgo(w.startedAt, now);
      return d >= from && d < to;
    });
  const current = inWindow(0, LOOKBACK_DAYS);
  // Solo se compara si el historial cubre casi todo el periodo anterior: con medio mes, todo «sube».
  const comparable = daysAgo(done[0].startedAt, now) >= LOOKBACK_DAYS * 2 - 7;
  const previous = comparable ? inWindow(LOOKBACK_DAYS, LOOKBACK_DAYS * 2) : [];
  const volume = (ws: Workout[]) => ws.reduce((n, w) => n + workoutVolume(w), 0);
  const records = current.reduce((n, w) => n + new Set(detectNewRecords(w, done, input.exercises).map((r) => r.exerciseId)).size, 0);
  const streak = weekStreak(done, now, input.activities);
  const [v, pv] = [volume(current), volume(previous)];
  const change = pv > 0 ? Math.round((v / pv - 1) * 100) : undefined;
  const better = current.length >= previous.length;
  return {
    pose: records > 0 ? 'celebra' : 'explica',
    text:
      previous.length === 0
        ? `Llevas ${plural(current.length, 'entreno', 'entrenos')} en las últimas 4 semanas. En unas semanas podré compararlas con las anteriores.`
        : better
          ? 'Vas bien: entrenas igual o más que el mes anterior.'
          : 'Este mes has entrenado menos que el anterior. Lo primero es recuperar el ritmo; el peso ya vendrá.',
    rows: [
      { label: 'Entrenos', value: previous.length > 0 ? `${current.length} (antes ${previous.length})` : String(current.length), good: better },
      ...(v > 0 ? [{ label: 'Kilos movidos', value: change === undefined ? `${Math.round(v / 1000)} t` : `${change > 0 ? '+' : ''}${change} %`, good: change === undefined || change >= 0 }] : []),
      { label: 'Ejercicios con récord', value: String(records), good: records > 0 },
      { label: 'Racha', value: plural(streak, 'semana', 'semanas'), good: streak > 1 },
    ],
    note: comparable ? 'Últimas 4 semanas frente a las 4 anteriores.' : 'Últimas 4 semanas.',
    actions: [{ kind: 'open', path: '/progress', label: 'Ver progreso' }],
  };
}

/* ---------- Durante y después del entreno ---------- */

export interface Line {
  pose: Pose;
  text: string;
}

/** Comentario tras marcar una serie. undefined si no hay nada útil que decir. */
export function liveLine(item: WorkoutExercise, setIndex: number, opts: { record: boolean; last: boolean }): Line | undefined {
  if (opts.record) return { pose: 'celebra', text: '¡Marca nueva! Respira y disfrútalo.' };
  const set = item.sets[setIndex];
  if (opts.last) return { pose: 'descansa', text: 'Era la última. Buen trabajo.' };
  const p = item.progression;
  if (set.type !== 'normal' || !p || set.reps === undefined || !set.weightKg) return undefined;
  if (set.reps < p.repMin) {
    const more = item.sets.some((s, i) => i > setIndex && !s.done);
    const lighter = floorTo(set.weightKg - p.increment, p.increment);
    if (!more || lighter <= 0) return undefined;
    return { pose: 'avisa', text: `Buscábamos ${p.repMin} o más. En la siguiente prueba con ${comma(lighter)} kg.` };
  }
  if (set.reps >= p.repMax) return { pose: 'explica', text: `Tope del rango. La próxima vez, ${comma(set.weightKg + p.increment)} kg.` };
  return undefined;
}

export interface Review {
  pose: Pose;
  title: string;
  /** Qué hacer la próxima vez. */
  points: string[];
}

/** Lo que dice al terminar un entreno. */
export function reviewWorkout(workout: Workout, history: Workout[], exercises: Map<string, Exercise>): Review {
  const records = new Set(detectNewRecords(workout, history, exercises).map((r) => r.exerciseId));
  const up: string[] = [];
  const down: string[] = [];
  for (const e of workout.exercises) {
    const p = e.progression;
    const exercise = exercises.get(e.exerciseId);
    if (!p || exercise?.type !== 'weight_reps' || isAssisted(exercise)) continue;
    const sets = countedSets(e.sets).filter((s) => s.weightKg && s.reps !== undefined);
    if (sets.length === 0) continue;
    if (sets.every((s) => s.reps! >= p.repMax)) up.push(exercise.name);
    else if (sets.filter((s) => s.reps! < p.repMin).length * 2 >= sets.length) down.push(exercise.name);
  }
  const points: string[] = [];
  if (up.length > 0) points.push(`Sube el peso en ${listOf(up.slice(0, 3))}: has llegado al tope en todas las series.`);
  if (down.length > 0) points.push(`En ${listOf(down.slice(0, 3))} te has quedado corto de repeticiones. Si se repite, baja un poco.`);
  const strength = workout.exercises.some((e) => exercises.get(e.exerciseId)?.type === 'weight_reps' || exercises.get(e.exerciseId)?.type === 'reps');
  if (points.length === 0) points.push(!strength ? 'Hecho y apuntado. La próxima vez, lo mismo o un poco más.' : 'Mismo plan la próxima vez: busca una repetición más en alguna serie.');
  return {
    pose: records.size > 0 ? 'celebra' : down.length > 0 && up.length === 0 ? 'piensa' : 'hola',
    title: records.size > 0 ? '¡Qué buen día!' : 'Un entreno más en la cuenta',
    points,
  };
}
