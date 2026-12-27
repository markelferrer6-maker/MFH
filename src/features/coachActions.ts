import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db, getSetting, setSetting } from '../db/db';
import type { Progression } from '../db/schema';
import { activeTips, coachTips, resetFor, type CoachAction, type CoachInput, type Tip } from '../domain/coach';
import { normalizePlan, todayPlan } from '../domain/plan';
import { coachSettings, useActivities, useDoneWorkouts, useExerciseMap, useSettings, useToday, type CoachSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { toast } from '../ui/toast';
import { startWorkout } from './actions';

/** Todo lo que el entrenador necesita saber. undefined mientras carga. */
export function useCoach(): { input: CoachInput; tips: Tip[]; settings: CoachSettings } | undefined {
  const workouts = useDoneWorkouts();
  const exercises = useExerciseMap();
  const activities = useActivities();
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), []);
  const all = useSettings();
  // Al cambiar de día cambian los consejos.
  const day = useToday();
  return useMemo(() => {
    if (!workouts || !exercises || !activities || !routines) return undefined;
    const settings = coachSettings(all);
    const plan = normalizePlan(all.weekPlan, routines);
    const now = new Date();
    const input: CoachInput = {
      workouts,
      exercises,
      activities,
      routines,
      plan,
      today: todayPlan(plan, routines, workouts, now),
      goal: settings.goal,
      now,
    };
    return { input, settings, tips: activeTips(coachTips(input), all.coachDismissed ?? {}, now) };
  }, [workouts, exercises, activities, routines, all, day]);
}

export async function patchCoach(patch: Partial<CoachSettings>): Promise<void> {
  await setSetting('coach', { ...(await getSetting<Partial<CoachSettings>>('coach', {})), ...patch });
}

export async function dismissTip(tip: Tip): Promise<void> {
  const before = await getSetting<Record<string, string>>('coachDismissed', {});
  // De paso se olvidan los descartes de hace más de un mes.
  const recent = Object.entries(before).filter(([, at]) => Date.now() - Date.parse(at) < 30 * 86_400_000);
  await setSetting('coachDismissed', { ...Object.fromEntries(recent), [tip.id]: new Date().toISOString() });
  toast({ text: 'No te lo repito en una semana', icon: 'check', action: { label: 'Deshacer', run: () => void setSetting('coachDismissed', before) } });
}

export async function runCoachAction(action: CoachAction): Promise<void> {
  if (action.kind === 'open') return navigate(action.path);
  if (action.kind === 'start') {
    const routine = await db.routines.get(action.routineId);
    if (routine) await startWorkout(routine);
    return;
  }
  // Nuevo punto de partida en las rutinas que tienen el ejercicio, cada una con su rango.
  const { exerciseId, weightKg, reps } = action;
  const at = new Date().toISOString();
  const before = new Map<string, (Progression | null | undefined)[]>();
  await db.transaction('rw', db.routines, async () => {
    for (const r of await db.routines.toArray()) {
      if (!r.exercises.some((e) => e.exerciseId === exerciseId && e.progression)) continue;
      before.set(r.id, r.exercises.map((e) => e.progression));
      await db.routines.put({
        ...r,
        // Con otra fecha, un borrador sin guardar de la rutina no puede pisar el cambio.
        updatedAt: at,
        exercises: r.exercises.map((e) => {
          if (e.exerciseId !== exerciseId || !e.progression) return e;
          return { ...e, progression: { ...e.progression, start: { at, ...resetFor(e.progression, weightKg, reps) } } };
        }),
      });
    }
  });
  const undo = () =>
    void db.transaction('rw', db.routines, async () => {
      for (const [id, list] of before) {
        const r = await db.routines.get(id);
        if (!r) continue;
        await db.routines.put({
          ...r,
          updatedAt: new Date().toISOString(),
          exercises: r.exercises.map((e, i) => {
            if (e.exerciseId !== exerciseId || e.progression?.start?.at !== at) return e;
            const { progression: _p, ...rest } = e;
            return list[i] === undefined ? rest : { ...rest, progression: list[i] };
          }),
        });
      }
    });
  toast({
    text: `La próxima vez, ${String(weightKg).replace('.', ',')} kg × ${reps}`,
    detail: 'Desde ahí vuelves a subir como siempre.',
    icon: 'check',
    action: { label: 'Deshacer', run: undo },
  });
}
