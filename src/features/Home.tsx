import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '../db/db';
import { SPORTS, uid, type Activity, type Exercise, type Routine, type Sport, type Workout } from '../db/schema';
import { totals } from '../domain/cardio';
import { DAY_LETTERS, DAY_NAMES, normalizePlan, todayPlan, type Today, type WeekPlan } from '../domain/plan';
import { activityByDay, dayKey, musclesOf, weekStart, weekStreak } from '../domain/stats';
import { lastDoneByRoutine } from '../domain/workout';
import { daysBetween, relDay } from '../lib/format';
import { fmtKm } from '../lib/cardioFormat';
import { fmtNum } from '../lib/format';
import { useActiveWorkout, useActivities, useDoneWorkouts, useExerciseMap, useSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { actionSheet, confirmDialog } from '../ui/dialogs';
import { ThumbStrip } from '../ui/ExerciseHelp';
import { Icon } from '../ui/Icon';
import { MuscleGlyph } from '../ui/MuscleMap';
import { Page } from '../ui/layout';
import { startWorkout } from './actions';
import { addMeasure, fmtMeasure } from './Body';
import { CoachCard } from './CoachScreen';

const isStandalone = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

function InstallHint() {
  const [hidden, setHidden] = useState(() => isStandalone() || localStorage.getItem('mfh.installHint') === 'off');
  if (hidden) return null;
  return (
    <div className="card banner">
      <span className="banner-icon">
        <Icon name="download" size={20} />
      </span>
      <div className="grow">
        <h2>Instala la app</h2>
        <p className="small muted">
          En Safari, pulsa Compartir y luego «Añadir a pantalla de inicio». Importa tus datos dentro de la app
          instalada: lo que guardes en el navegador no pasa a ella.
        </p>
      </div>
      <button
        className="icon-btn"
        aria-label="Ocultar aviso"
        onClick={() => {
          localStorage.setItem('mfh.installHint', 'off');
          setHidden(true);
        }}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}


/** La semana en curso, de lunes a domingo, con los días entrenados marcados. */
function WeekCard({
  done,
  activities,
  goals,
  plan,
}: {
  done: Workout[];
  activities: Activity[];
  goals: Partial<Record<Sport, number>>;
  plan: WeekPlan | null;
}) {
  const now = new Date();
  const start = weekStart(now);
  const days = useMemo(() => activityByDay(done, activities), [done, activities]);
  const streak = useMemo(() => weekStreak(done, new Date(), activities), [done, activities]);
  const today = dayKey(now);
  const startMs = start.getTime();
  const count = [...done, ...activities].filter((x) => Date.parse(x.startedAt) >= startMs).length;
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const goalRows = (Object.keys(goals) as Sport[]).flatMap((sport) => {
    const km = goals[sport];
    return km ? [{ sport, km, doneKm: totals(activities, start, tomorrow, sport).distanceM / 1000 }] : [];
  });

  return (
    <div className="card stack">
      <div className="row">
        <div className="grow">
          <div className="eyebrow">Esta semana</div>
          <div className="big-num">
            {count} <small>{count === 1 ? 'sesión' : 'sesiones'}</small>
          </div>
        </div>
        {streak > 1 && (
          <span className="chip accent" aria-label={`Racha: ${streak} semanas seguidas`}>
            <Icon name="flame" size={16} />
            {streak} sem.
          </span>
        )}
        <button className="chip" onClick={() => navigate('/plan')}>
          <Icon name="calendar" size={16} />
          {plan ? 'Plan' : 'Planificar'}
        </button>
      </div>
      <div className="week-days" role="list">
        {DAY_LETTERS.map((letter, i) => {
          const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
          const key = dayKey(date);
          const trained = days.has(key);
          const planned = Boolean(plan?.[i]) && !trained && key >= today;
          const cls = `week-day${trained ? ' on' : ''}${key === today ? ' today' : ''}${key > today ? ' future' : ''}${planned ? ' planned' : ''}`;
          return (
            <div
              key={key}
              className={cls}
              role="listitem"
              aria-label={`${DAY_NAMES[i]} ${date.getDate()}: ${trained ? 'entrenado' : planned ? 'toca entrenar' : key > today ? 'aún no ha llegado' : 'sin entreno'}`}
            >
              <span className="dot">{trained ? <Icon name="check" size={18} /> : date.getDate()}</span>
              <span aria-hidden="true">{letter}</span>
            </div>
          );
        })}
      </div>
      {goalRows.map((g) => (
        <div key={g.sport} className="stack" style={{ gap: 6 }}>
          <div className="row small">
            <span className="grow muted">{SPORTS[g.sport].label}: objetivo semanal</span>
            <b style={{ fontVariantNumeric: 'tabular-nums' }}>
              {fmtKm(g.doneKm * 1000)} / {fmtNum(g.km)} km
            </b>
          </div>
          <div className="goal-bar" role="img" aria-label={`${fmtKm(g.doneKm * 1000)} de ${fmtNum(g.km)} kilómetros`}>
            <span style={{ width: `${Math.min(100, (g.doneKm / g.km) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const dayName = (day: number): string => DAY_NAMES[day].toLowerCase();

/** Lo primero que se ve: qué toca hoy y un botón para empezar. */
function TodayCard({
  today,
  exercises,
  lastDone,
}: {
  today: Today;
  exercises: Map<string, Exercise>;
  lastDone: Map<string, string>;
}) {
  if (today.kind === 'none') return null;
  if (today.kind === 'routine') {
    const { routine } = today;
    const last = lastDone.get(routine.id);
    const sets = routine.exercises.reduce((n, e) => n + e.sets.length, 0);
    return (
      <div className="card hero stack today-card">
        <div className="today-top">
          <div className="grow">
            <div className="eyebrow">{today.planned ? 'Hoy toca' : 'Te sugiero'}</div>
            <h2>{routine.name}</h2>
            <p className="small muted">
              {routine.exercises.length} ejercicios · {sets} series
              {last && (
                <>
                  <br />
                  Última vez {relDay(last)}
                </>
              )}
            </p>
          </div>
          <MuscleGlyph values={musclesOf(routine.exercises, exercises)} />
        </div>
        <button className="btn primary block lg" onClick={() => startWorkout(routine)}>
          <Icon name="play" size={18} /> Empezar entreno
        </button>
      </div>
    );
  }
  const missed = today.kind === 'rest' ? today.missed : undefined;
  return (
    <div className="card stack today-card">
      <div className="today-top">
        <span className={`end-badge small${today.kind === 'done' ? '' : ' rest'}`}>
          <Icon name={today.kind === 'done' ? 'check' : 'moon'} size={26} />
        </span>
        <div className="grow">
          <div className="eyebrow">{today.kind === 'done' ? 'Hecho por hoy' : 'Hoy'}</div>
          <h2>{today.kind === 'done' ? today.routine.name : 'Día de descanso'}</h2>
          {today.next && (
            <p className="small muted">
              Siguiente: {today.next.routine.name}, {dayName(today.next.day)}
            </p>
          )}
        </div>
      </div>
      {missed && (
        <button className="btn soft block" onClick={() => startWorkout(missed.routine)}>
          <Icon name="play" size={16} /> Recuperar {missed.routine.name} del {dayName(missed.day)}
        </button>
      )}
    </div>
  );
}

const eyebrowFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

export function Home() {
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), []);
  const done = useDoneWorkouts();
  const active = useActiveWorkout();
  const exercises = useExerciseMap();
  const settings = useSettings();
  const activities = useActivities();

  const lastDone = useMemo(() => lastDoneByRoutine(done ?? []), [done]);
  const plan = useMemo(() => normalizePlan(settings.weekPlan, routines ?? []), [settings.weekPlan, routines]);
  const today = useMemo(() => todayPlan(plan, routines ?? [], done ?? []), [plan, routines, done]);
  const weight = useLiveQuery(async () => (await db.measurements.where('kind').equals('weight').sortBy('date')).at(-1), []);
  const eyebrow = eyebrowFmt.format(new Date());

  if (!routines || !done || !exercises || !activities || active === undefined) {
    return (
      <Page title="Fitness" eyebrow={eyebrow}>
        {null}
      </Page>
    );
  }

  const backupAge = settings.lastBackupAt ? daysBetween(settings.lastBackupAt) : null;
  const needsBackup = done.length > 0 && (backupAge === null || backupAge > 7);
  const exercisesOf = (r: Routine) => r.exercises.map((e) => exercises.get(e.exerciseId));
  const countLabel = (r: Routine) => `${r.exercises.length} ${r.exercises.length === 1 ? 'ejercicio' : 'ejercicios'}`;

  const move = async (i: number, dir: -1 | 1) => {
    const next = [...routines];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    await db.routines.bulkPut(next.map((r, order) => ({ ...r, order })));
  };

  const menu = async (r: Routine, i: number) => {
    const choice = await actionSheet({
      title: r.name,
      actions: [
        { id: 'edit', label: 'Editar', icon: 'edit' },
        { id: 'duplicate', label: 'Duplicar', icon: 'copy' },
        i > 0 && { id: 'up', label: 'Subir', icon: 'arrowUp' },
        i < routines.length - 1 && { id: 'down', label: 'Bajar', icon: 'arrowDown' },
        { id: 'delete', label: 'Eliminar rutina', icon: 'trash', danger: true },
      ],
    });
    if (choice === 'edit') navigate(`/routine/${r.id}`);
    else if (choice === 'duplicate') {
      await db.routines.add({ ...r, id: uid(), name: `${r.name} (copia)`, order: routines.length, updatedAt: new Date().toISOString() });
    } else if (choice === 'up') await move(i, -1);
    else if (choice === 'down') await move(i, 1);
    else if (choice === 'delete') {
      const ok = await confirmDialog({
        title: `¿Eliminar «${r.name}»?`,
        message: 'Los entrenos que ya hiciste con ella se conservan en el historial.',
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (ok) await db.routines.delete(r.id);
    }
  };

  return (
    <Page title="Fitness" eyebrow={eyebrow}>
      <InstallHint />

      {!active && <CoachCard />}
      {!active && <TodayCard today={today} exercises={exercises} lastDone={lastDone} />}

      {done.length + activities.length > 0 && (
        <WeekCard done={done} activities={activities} goals={settings.cardioGoalKm ?? {}} plan={plan} />
      )}

      {done.length > 0 && (
        <button className="card tappable row" onClick={() => addMeasure('weight')}>
          <span className="toast-icon">
            <Icon name="scale" size={20} />
          </span>
          <span className="grow">
            <b>{weight ? fmtMeasure('weight', weight.value) : 'Peso corporal'}</b>
            <span className="small muted" style={{ display: 'block' }}>
              {weight ? `Peso corporal · ${relDay(weight.date)}` : 'Toca para apuntarlo'}
            </span>
          </span>
          <span className="muted">
            <Icon name="plus" size={20} />
          </span>
        </button>
      )}

      {needsBackup && (
        <div className="card card-warn banner">
          <span className="banner-icon">
            <Icon name="shield" size={20} />
          </span>
          <div className="grow stack" style={{ gap: 8 }}>
            <div>
              <h2>Haz una copia de seguridad</h2>
              <p className="small">
                {backupAge === null ? 'Aún no has exportado tus datos.' : `La última copia es de hace ${backupAge} días.`}{' '}
                Tus entrenos solo están en este móvil.
              </p>
            </div>
            <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => navigate('/settings', { replace: true })}>
              Ir a copias
            </button>
          </div>
        </div>
      )}

      {routines.length === 0 && done.length === 0 && (
        <div className="card hero stack">
          <div>
            <div className="eyebrow">Bienvenido</div>
            <h2>Empieza aquí</h2>
          </div>
          <p className="muted">
            Si tienes un archivo de copia o de importación, cárgalo desde Ajustes. Si no, crea tu primera rutina.
          </p>
          <button className="btn primary block lg" onClick={() => navigate('/settings', { replace: true })}>
            <Icon name="upload" size={18} /> Importar datos
          </button>
        </div>
      )}

      <h2 className="section-title">Rutinas</h2>
      {routines.map((r, i) => {
        const last = lastDone.get(r.id);
        const muscles = musclesOf(r.exercises, exercises);
        return (
          <div className="card stack" key={r.id}>
            <div className="routine-top">
              <button className="grow routine-open" onClick={() => navigate(`/routine/${r.id}`)}>
                <h2>{r.name}</h2>
                <span className="small muted">
                  {countLabel(r)}
                  <br />
                  {last ? `Última vez ${relDay(last)}` : 'Sin hacer todavía'}
                </span>
              </button>
              <MuscleGlyph values={muscles} />
              <button className="icon-btn" onClick={() => menu(r, i)} aria-label={`Opciones de ${r.name}`}>
                <Icon name="more" />
              </button>
            </div>
            <div className="row">
              <div className="grow">
                <ThumbStrip exercises={exercisesOf(r)} max={r.exercises.length > 3 ? 2 : 3} />
              </div>
              <button className="btn sm soft" onClick={() => startWorkout(r)} aria-label={`Empezar ${r.name}`}>
                <Icon name="play" size={16} /> Empezar
              </button>
            </div>
          </div>
        );
      })}

      <button className="btn soft block" onClick={() => navigate('/program')}>
        <Icon name="calendar" size={18} /> Créame un programa
      </button>
      <div className="row">
        <button className="btn grow" onClick={() => navigate('/routine/new')}>
          <Icon name="plus" size={18} /> Nueva rutina
        </button>
        <button className="btn grow" onClick={() => startWorkout()}>
          <Icon name="dumbbell" size={18} /> Entreno libre
        </button>
      </div>
    </Page>
  );
}
