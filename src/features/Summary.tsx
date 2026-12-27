import { useEffect, useMemo, useState } from 'react';
import { achievements, newLevels } from '../domain/achievements';
import { reviewWorkout } from '../domain/coach';
import {
  RECORD_LABELS,
  RECORD_UNITS,
  detectNewRecords,
  musclesOf,
  previousOfRoutine,
  weekStreak,
  workoutDurationSec,
  workoutSetCount,
  workoutVolume,
} from '../domain/stats';
import { fmt1, fmtDuration, fmtInt, relDay } from '../lib/format';
import { coachSettings, useActivities, useDoneWorkouts, useExerciseMap, useSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { CoachBubble, CoachFigure } from '../ui/Coach';
import { Icon } from '../ui/Icon';
import { MuscleGlyph } from '../ui/MuscleMap';
import { Page } from '../ui/layout';
import { ACHIEVEMENTS } from './ProgressWidgets';

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Número que sube desde cero al aparecer. */
function CountUp({ to, format }: { to: number; format: (n: number) => string }) {
  const [value, setValue] = useState(() => (reducedMotion() ? to : 0));
  useEffect(() => {
    if (reducedMotion()) return setValue(to);
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(t) {
      const p = Math.min(1, (t - start) / 800);
      setValue(to * (1 - (1 - p) ** 3));
      if (p < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{format(value)}</>;
}

/** Lo que se ve al terminar un entreno: el resultado, comparado y celebrado. */
export function Summary({ id }: { id: string }) {
  const history = useDoneWorkouts();
  const exercises = useExerciseMap();
  const activities = useActivities();
  const coach = coachSettings(useSettings());
  const workout = history?.find((w) => w.id === id);

  const data = useMemo(() => {
    if (!workout || !history || !exercises || !activities) return null;
    const others = history.filter((w) => w.id !== workout.id);
    return {
      records: detectNewRecords(workout, history, exercises),
      previous: previousOfRoutine(workout, history),
      levels: newLevels(achievements(others, exercises, activities), achievements(history, exercises, activities)),
      streak: weekStreak(history, new Date(), activities),
      muscles: musclesOf(workout.exercises, exercises),
      review: reviewWorkout(workout, history, exercises),
    };
  }, [workout, history, exercises, activities]);

  if (!history || !exercises || !activities) return <Page title="Resumen" back="/">{null}</Page>;
  if (!workout || !data) {
    return (
      <Page title="Resumen" back="/">
        <div className="empty">Este entreno ya no existe.</div>
      </Page>
    );
  }

  const volume = workoutVolume(workout);
  const { records, previous, levels, streak, muscles, review } = data;
  const before = previous ? workoutVolume(previous) : 0;
  const change = before > 0 && volume > 0 ? Math.round((volume / before - 1) * 100) : null;
  // Un récord por ejercicio: el primero de la lista es el más importante.
  const best = [...new Map([...records].reverse().map((r) => [r.exerciseId, r])).values()].reverse();
  const topMuscles = [...muscles].sort((a, b) => b[1] - a[1]).map(([m]) => m);

  return (
    <Page title="Resumen" back="/" onBack={() => navigate('/', { replace: true })}>
      <div className="card hero summary">
        <div className="eyebrow">{records.length > 0 ? 'Hoy has batido marcas' : 'Entreno guardado'}</div>
        <h2>{workout.name}</h2>
        <MuscleGlyph values={muscles} large />
        <p className="small muted">{topMuscles.slice(0, 4).join(' · ')}</p>
        <div className="summary-stats">
          <div>
            <b>{fmtDuration(workoutDurationSec(workout))}</b>
            <span>Duración</span>
          </div>
          <div>
            <b>
              <CountUp to={workoutSetCount(workout)} format={(n) => fmtInt(Math.round(n))} />
            </b>
            <span>Series</span>
          </div>
          <div>
            <b>{volume > 0 ? <CountUp to={volume} format={(n) => fmtInt(n)} /> : '—'}</b>
            <span>kg movidos</span>
          </div>
        </div>
      </div>

      {!coach.hidden && (
        <section className="coach-card" aria-label={`Comentario de ${coach.name}`}>
          <CoachFigure pose={review.pose} />
          <CoachBubble>
            <h2>{review.title}</h2>
            {review.points.map((p) => (
              <p className="small" key={p}>
                {p}
              </p>
            ))}
          </CoachBubble>
        </section>
      )}

      {previous && change !== null && (
        <div className="card row">
          <span className="toast-icon">
            <Icon name="trend" size={20} />
          </span>
          <p className="grow">
            {change === 0 ? (
              'Mismo volumen que la última vez'
            ) : (
              <>
                <b>{Math.abs(change)} %</b> {change > 0 ? 'más' : 'menos'} volumen que la última vez
              </>
            )}{' '}
            <span className="small muted">({relDay(previous.startedAt)}: {fmtInt(before)} kg)</span>
          </p>
        </div>
      )}

      {best.length > 0 && (
        <div className="card">
          <h2>{best.length === 1 ? 'Récord personal' : 'Récords personales'}</h2>
          {best.map((r) => (
            <div className="pr" key={r.exerciseId}>
              <span className="ico">
                <Icon name="trophy" />
              </span>
              <div>
                <div style={{ fontWeight: 600 }}>{exercises.get(r.exerciseId)?.name}</div>
                <div className="small muted">
                  {RECORD_LABELS[r.kind]}: {fmt1(r.value)} {RECORD_UNITS[r.kind]} (antes {fmt1(r.previous)})
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {levels.map((a) => (
        <div className="card card-accent row" key={a.id}>
          <span className="badge-icon won">
            <Icon name={ACHIEVEMENTS[a.id].icon} size={22} />
          </span>
          <p className="grow">
            <span className="small muted">Logro nuevo</span>
            <br />
            <b>{ACHIEVEMENTS[a.id].goal(a.levels[a.level - 1])}</b>
          </p>
        </div>
      ))}

      {streak > 1 && (
        <p className="muted summary-streak">
          <Icon name="flame" size={18} /> {streak} semanas seguidas entrenando
        </p>
      )}

      <button className="btn primary block lg" onClick={() => navigate('/', { replace: true })}>
        Listo
      </button>
      <button className="btn block" onClick={() => navigate(`/history/${workout.id}`, { replace: true })}>
        Ver el entreno completo
      </button>
    </Page>
  );
}
