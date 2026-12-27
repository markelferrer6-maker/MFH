import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '../db/db';
import type { Activity, Exercise, Workout } from '../db/schema';
import { achievements, type AchievementId } from '../domain/achievements';
import { activityByDay, dayKey, daysSinceMuscle, muscleSets, weekStart, weekStreak } from '../domain/stats';
import { fmtDistance } from '../lib/cardioFormat';
import { fmt1, fmtDate, fmtDateShort, fmtInt, fmtNum } from '../lib/format';
import { useSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { LineChart } from '../ui/charts';
import { Icon, type IconName } from '../ui/Icon';
import { MuscleMap } from '../ui/MuscleMap';
import { addMeasure, chartPoints, fmtMeasure } from './Body';

/* ---------- Peso corporal ---------- */

export function BodyWeightCard() {
  const rows = useLiveQuery(() => db.measurements.where('kind').equals('weight').sortBy('date'), []);
  const settings = useSettings();
  if (!rows) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  const delta = rows.length > 1 ? last.value - first.value : null;
  return (
    <div className="card stack">
      <div className="row">
        <div className="grow">
          <h2>Peso corporal</h2>
          <div className="small muted">
            {last ? `${fmtMeasure('weight', last.value)} · ${fmtDate(last.date)}` : 'Aún no has registrado tu peso.'}
            {delta !== null && ` · ${delta > 0 ? '+' : ''}${fmtNum(Math.round(delta * 10) / 10)} kg desde el ${fmtDateShort(first.date)}`}
          </div>
        </div>
      </div>
      {rows.length > 1 && <LineChart points={chartPoints(rows)} unit="kg" title="Peso corporal" goal={settings.goalWeight} />}
      <div className="row">
        <button className="btn grow" onClick={() => addMeasure('weight')}>
          <Icon name="plus" size={18} /> Registrar peso
        </button>
        <button className="btn grow" onClick={() => navigate('/body')}>
          Medidas
        </button>
      </div>
    </div>
  );
}

/* ---------- Calendario ---------- */

const WEEKS = 26;
const setLevel = (sets: number): number => (sets <= 0 ? 0 : sets <= 12 ? 1 : sets <= 24 ? 2 : 3);
const kmLevel = (m: number): number => (m <= 0 ? 0 : m < 5000 ? 1 : m < 12_000 ? 2 : 3);
const level = (sets: number, distanceM: number): number => Math.max(setLevel(sets), kmLevel(distanceM));

export function CalendarCard({ done, activities }: { done: Workout[]; activities: Activity[] }) {
  const now = new Date();
  const days = useMemo(() => activityByDay(done, activities), [done, activities]);
  const streak = useMemo(() => weekStreak(done, new Date(), activities), [done, activities]);
  const start = weekStart(now);
  start.setDate(start.getDate() - (WEEKS - 1) * 7);
  const todayKey = dayKey(now);

  const cells: { key: string; date: Date; future: boolean }[] = [];
  const months: { week: number; label: string }[] = [];
  for (let w = 0; w < WEEKS; w++) {
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
      const key = dayKey(date);
      cells.push({ key, date, future: key > todayKey });
      if (d === 0 && (w === 0 || date.getDate() <= 7)) {
        const label = new Intl.DateTimeFormat('es-ES', { month: 'short' }).format(date).replace('.', '');
        if (months[months.length - 1]?.label !== label) months.push({ week: w, label });
      }
    }
  }
  // El primer mes puede asomar solo una o dos columnas: su nombre pisaría al siguiente.
  if (months.length > 1 && months[1].week < 3) months.shift();
  const trained = cells.filter((c) => days.has(c.key)).length;

  return (
    <div className="card stack">
      <div className="row">
        <h2 className="grow">Calendario</h2>
        <span className="small muted">
          Racha: <b style={{ color: 'var(--text)' }}>{streak}</b> {streak === 1 ? 'semana' : 'semanas'}
        </span>
      </div>
      <div className="cal">
        <div className="cal-months" style={{ gridTemplateColumns: `repeat(${WEEKS}, 1fr)` }} aria-hidden="true">
          {months.map((m) => (
            <span key={`${m.week}-${m.label}`} style={{ gridColumn: m.week + 1 }}>
              {m.label}
            </span>
          ))}
        </div>
        <div className="cal-grid" role="group" aria-label={`Últimas ${WEEKS} semanas: ${trained} días con entreno`}>
          {cells.map((c) => {
            const day = days.get(c.key);
            if (c.future) return <span key={c.key} className="cal-cell future" />;
            if (!day) return <span key={c.key} className="cal-cell" />;
            const parts = [
              day.workoutIds.length > 0 && `${day.sets} series de fuerza`,
              day.activityIds.length > 0 && `${fmtDistance(day.distanceM)} de cardio`,
            ].filter(Boolean);
            const label = `${fmtDate(c.date.toISOString())}: ${parts.join(' y ')}`;
            return (
              <button
                key={c.key}
                className={`cal-cell l${level(day.sets, day.distanceM)}`}
                aria-label={label}
                title={label}
                onClick={() =>
                  navigate(day.workoutIds.length > 0 ? `/history/${day.workoutIds[0]}` : `/activity/${day.activityIds[0]}`)
                }
              />
            );
          })}
        </div>
      </div>
      <div className="row small muted">
        <span className="grow">
          {trained} días con entreno en {WEEKS} semanas
        </span>
        <span>Menos</span>
        <span className="cal-legend" aria-hidden="true">
          <i className="cal-cell l1" />
          <i className="cal-cell l2" />
          <i className="cal-cell l3" />
        </span>
        <span>Más</span>
      </div>
    </div>
  );
}

/* ---------- Series por músculo ---------- */

const sinceLabel = (days: number): string => (days === 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} días`);
/** A partir de estos días se considera descansado: pauta orientativa, no una medida. */
const RESTED_DAYS = 3;

export function MuscleCard({ done, exercises }: { done: Workout[]; exercises: Map<string, Exercise> }) {
  const [view, setView] = useState<'7d' | '28d' | 'rest'>('7d');
  const rows = useMemo(() => {
    const to = new Date(Date.now() + 60_000);
    const from = new Date(to.getTime() - (view === '28d' ? 28 : 7) * 86_400_000);
    const totals = muscleSets(done, exercises, from, to);
    const divisor = view === '28d' ? 4 : 1;
    return [...totals].map(([muscle, n]) => ({ muscle, value: n / divisor })).sort((a, b) => b.value - a.value);
  }, [done, exercises, view]);
  const since = useMemo(() => daysSinceMuscle(done, exercises), [done, exercises]);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const values =
    view === 'rest'
      ? new Map([...since].map(([m, d]) => [m, Math.max(0, RESTED_DAYS - d)]))
      : new Map(rows.map((r) => [r.muscle, r.value]));
  const describe = (muscles: string[], value: number): string => {
    if (view !== 'rest') return `${fmt1(value)} ${view === '7d' ? 'series' : 'series por semana'}`;
    const days = Math.min(...muscles.map((m) => since.get(m) ?? Infinity));
    return Number.isFinite(days) ? `trabajado ${sinceLabel(days)}` : 'sin trabajar en dos semanas';
  };
  const tabs = [
    ['7d', '7 días'],
    ['28d', 'Media semanal'],
    ['rest', 'Recuperación'],
  ] as const;

  return (
    <div className="card stack">
      <h2>{view === 'rest' ? 'Recuperación' : 'Series por músculo'}</h2>
      <div className="chips" role="group" aria-label="Qué mostrar">
        {tabs.map(([id, label]) => (
          <button key={id} className={`chip${view === id ? ' on' : ''}`} aria-pressed={view === id} onClick={() => setView(id)}>
            {label}
          </button>
        ))}
      </div>
      {(view === 'rest' ? since.size : rows.length) === 0 ? (
        <div className="empty">Sin entrenos en este periodo.</div>
      ) : (
        <div className="muscle-layout">
          <MuscleMap key={view === 'rest' ? 'rest' : 'sets'} values={values} describe={describe} hint="Toca un músculo para ver el detalle." />
          <div className="muscle-bars">
            {view === 'rest'
              ? [...since]
                  .sort((a, b) => a[1] - b[1])
                  .map(([muscle, days]) => (
                    <div className="row small" key={muscle}>
                      <span className="grow">{muscle}</span>
                      <span className={days >= RESTED_DAYS ? 'muted' : ''}>{sinceLabel(days)}</span>
                    </div>
                  ))
              : rows.map((r) => (
                  <div className="muscle-row" key={r.muscle}>
                    <span className="name ellipsis">{r.muscle}</span>
                    <span className="track">
                      <span className="fill" style={{ width: `${(r.value / max) * 100}%` }} />
                    </span>
                    <span className="num">{fmt1(r.value)}</span>
                  </div>
                ))}
          </div>
        </div>
      )}
      <p className="small muted">
        {view === 'rest'
          ? 'Cuanto más intenso, más reciente. Solo mira los días pasados, no lo cansado que estés de verdad.'
          : view === '28d'
            ? 'Media de las últimas 4 semanas, sin calentamiento. Cada ejercicio cuenta solo para su músculo principal.'
            : 'Series de trabajo (sin calentamiento). Cada ejercicio cuenta solo para su músculo principal.'}
      </p>
    </div>
  );
}

/* ---------- Logros ---------- */

export const ACHIEVEMENTS: Record<AchievementId, { title: string; icon: IconName; format: (n: number) => string; goal: (n: number) => string }> = {
  workouts: { title: 'Entrenos', icon: 'dumbbell', format: fmtInt, goal: (n) => (n === 1 ? 'Primer entreno' : `${fmtInt(n)} entrenos`) },
  streak: { title: 'Mejor racha', icon: 'flame', format: (n) => `${fmtInt(n)} sem.`, goal: (n) => `${fmtInt(n)} semanas seguidas` },
  volume: { title: 'Levantado', icon: 'scale', format: (n) => `${fmtInt(n)} t`, goal: (n) => `${fmtInt(n)} toneladas` },
  sets: { title: 'Series', icon: 'check', format: fmtInt, goal: (n) => `${fmtInt(n)} series` },
  records: { title: 'Récords', icon: 'trophy', format: fmtInt, goal: (n) => `${fmtInt(n)} récords` },
  distance: { title: 'Cardio', icon: 'trend', format: (n) => `${fmtInt(n)} km`, goal: (n) => `${fmtInt(n)} km` },
};

export function AchievementsCard({ done, activities, exercises }: { done: Workout[]; activities: Activity[]; exercises: Map<string, Exercise> }) {
  const list = useMemo(() => achievements(done, exercises, activities), [done, exercises, activities]);
  return (
    <div className="card stack">
      <h2>Logros</h2>
      <div className="badges">
        {list.map((a) => {
          const info = ACHIEVEMENTS[a.id];
          const from = a.level > 0 ? a.levels[a.level - 1] : 0;
          const pct = a.next === undefined ? 100 : Math.min(100, Math.max(0, ((a.value - from) / (a.next - from)) * 100));
          return (
            <div className={`badge${a.level > 0 ? ' won' : ''}`} key={a.id}>
              <span className="badge-icon">
                <Icon name={info.icon} size={22} />
              </span>
              <b>{info.format(a.value)}</b>
              <span className="small muted">{info.title}</span>
              <span className="goal-bar" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </span>
              <span className="badge-next">{a.next === undefined ? 'Máximo alcanzado' : `Siguiente: ${info.goal(a.next)}`}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
