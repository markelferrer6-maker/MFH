import { useLiveQuery } from 'dexie-react-hooks';
import { db, setSetting } from '../db/db';
import { DAY_NAMES, normalizePlan, weekdayIndex, type WeekPlan as Plan } from '../domain/plan';
import { musclesOf } from '../domain/stats';
import { useExerciseMap, useSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { actionSheet } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { MuscleGlyph } from '../ui/MuscleMap';
import { Page } from '../ui/layout';

/** Qué rutina toca cada día. Se guarda al momento. */
export function WeekPlanScreen() {
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), []);
  const exercises = useExerciseMap();
  const settings = useSettings();
  if (!routines || !exercises) return <Page title="Plan semanal" back="/">{null}</Page>;

  const plan: Plan = normalizePlan(settings.weekPlan, routines) ?? Array.from({ length: 7 }, () => null);
  const today = weekdayIndex(new Date());

  const choose = async (day: number) => {
    const choice = await actionSheet({
      title: DAY_NAMES[day],
      actions: [
        ...routines.map((r) => ({ id: r.id, label: r.name, selected: plan[day] === r.id })),
        { id: '', label: 'Descanso', icon: 'moon' as const, selected: plan[day] === null },
      ],
    });
    if (choice === undefined) return;
    await setSetting('weekPlan', plan.map((x, i) => (i === day ? choice || null : x)));
  };

  if (routines.length === 0) {
    return (
      <Page title="Plan semanal" back="/">
        <div className="empty">Crea primero una rutina y vuelve para repartirlas por la semana.</div>
        <button className="btn primary block" onClick={() => navigate('/routine/new')}>
          Nueva rutina
        </button>
      </Page>
    );
  }
  return (
    <Page title="Plan semanal" back="/">
      <p className="muted">Toca un día para elegir qué rutina haces. Inicio te dirá cada día lo que toca.</p>
      <div className="list">
        {plan.map((id, day) => {
          const routine = routines.find((r) => r.id === id);
          return (
            <button className="list-item plan-day" key={day} onClick={() => choose(day)} aria-label={`${DAY_NAMES[day]}: ${routine?.name ?? 'descanso'}. Cambiar`}>
              <span className="grow">
                <span className={`eyebrow${day === today ? ' today' : ''}`}>{day === today ? `${DAY_NAMES[day]} · hoy` : DAY_NAMES[day]}</span>
                <span className={`title${routine ? '' : ' muted'}`} style={{ display: 'block' }}>
                  {routine?.name ?? 'Descanso'}
                </span>
              </span>
              {routine ? (
                <MuscleGlyph values={musclesOf(routine.exercises, exercises)} />
              ) : (
                <span className="muted">
                  <Icon name="moon" size={20} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {plan.some((x) => x !== null) && (
        <button className="btn block" onClick={() => setSetting('weekPlan', null)}>
          Quitar el plan
        </button>
      )}
    </Page>
  );
}
