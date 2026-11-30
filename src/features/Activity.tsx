import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, Suspense, useMemo, useState } from 'react';
import { db } from '../db/db';
import { GEAR_KINDS, SPORTS, type Activity, type Sport, type Track } from '../db/schema';
import { BEST_LABELS, paceSecPerKm, personalBests, speedKmh } from '../domain/cardio';
import { valueAtDistance } from '../domain/geo';
import { fmtDistance, fmtKm, fmtPace, fmtRate, rateLabel } from '../lib/cardioFormat';
import { clock, fmt1, fmtDate, fmtInt, fmtTime } from '../lib/format';
import { useActivities } from '../lib/hooks';
import { goBack } from '../lib/router';
import { LineChart, type LinePoint } from '../ui/charts';
import { actionSheet, confirmDialog, promptDialog } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { RouteTrace } from '../ui/RouteTrace';

const RouteMap = lazy(() => import('../ui/RouteMap'));

const BUCKETS = 80;

/** Marcas del eje del ritmo en saltos naturales (15 s, 30 s, 1 min...). */
function paceTicks(min: number, max: number): number[] {
  const step = [10, 15, 30, 60, 120, 300].find((s) => (max - min) / s <= 4) ?? 600;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v < max + step; v += step) out.push(v);
  return out;
}

interface Profile {
  rate: LinePoint[];
  ele: LinePoint[];
  hr: LinePoint[];
}

/** Series para las gráficas: el recorrido se trocea por distancia en tramos iguales. */
function buildProfile(track: Track, pace: boolean): Profile {
  const total = track.d[track.d.length - 1];
  const out: Profile = { rate: [], ele: [], hr: [] };
  if (total <= 0) return out;
  let prevT = 0;
  let prevD = 0;
  let from = 0;
  for (let k = 1; k <= BUCKETS; k++) {
    const dist = (total * k) / BUCKETS;
    const at = valueAtDistance(track.d, track.t, dist, from);
    const dd = dist - prevD;
    const dt = at.value - prevT;
    const x = { date: new Date(dist), label: `${fmtKm(dist)} km` };
    if (dd > 0 && dt > 0) out.rate.push({ ...x, value: pace ? (dt / dd) * 1000 : (dd / dt) * 3.6 });
    if (track.ele) out.ele.push({ ...x, value: valueAtDistance(track.d, track.ele, dist, from).value });
    if (track.hr) {
      const hr = valueAtDistance(track.d, track.hr, dist, from).value;
      if (hr > 0) out.hr.push({ ...x, value: hr });
    }
    prevT = at.value;
    prevD = dist;
    from = Math.max(0, at.index - 1);
  }
  if (pace && out.rate.length > 0) {
    // Las paradas disparan el ritmo; se recorta para que no aplasten el resto de la gráfica.
    const sorted = out.rate.map((p) => p.value).sort((a, b) => a - b);
    const cap = sorted[Math.floor(sorted.length / 2)] * 1.8;
    out.rate = out.rate.map((p) => ({ ...p, value: Math.min(p.value, cap) }));
  }
  return out;
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="stat">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
    </div>
  );
}

function Splits({ activity }: { activity: Activity }) {
  const pace = SPORTS[activity.sport].pace;
  const speeds = activity.splits.map((s) => (s.sec > 0 ? s.distanceM / s.sec : 0));
  const max = Math.max(...speeds, 0.001);
  const hasEle = activity.splits.some((s) => s.elevGainM !== undefined);
  const hasHr = activity.splits.some((s) => s.avgHr !== undefined);
  return (
    <div className="card stack">
      <h2>Parciales</h2>
      <div className="splits" role="table" aria-label="Parciales por kilómetro">
        <div className="split head" role="row">
          <span role="columnheader">Km</span>
          <span role="columnheader">{pace ? 'Ritmo' : 'km/h'}</span>
          <span aria-hidden="true" />
          {hasEle && <span role="columnheader">Desn.</span>}
          {hasHr && <span role="columnheader">FC</span>}
        </div>
        {activity.splits.map((s, i) => (
          <div className="split" role="row" key={s.km}>
            <span role="cell" className="km">
              {s.distanceM >= 995 ? s.km : fmt1(s.km - 1 + s.distanceM / 1000)}
            </span>
            <span role="cell" className="rate">
              {pace ? fmtPace(paceSecPerKm(s.distanceM, s.sec)) : fmt1(speedKmh(s.distanceM, s.sec))}
            </span>
            <span className="track" aria-hidden="true">
              <span className="fill" style={{ width: `${(speeds[i] / max) * 100}%` }} />
            </span>
            {hasEle && <span role="cell">{s.elevGainM !== undefined ? `+${fmtInt(s.elevGainM)}` : '—'}</span>}
            {hasHr && <span role="cell">{s.avgHr ?? '—'}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ActivityDetail({ id }: { id: string }) {
  const activity = useLiveQuery(async () => (await db.activities.get(id)) ?? null, [id]);
  const track = useLiveQuery(async () => (await db.tracks.get(id)) ?? null, [id]);
  const gear = useLiveQuery(() => db.gear.toArray(), []);
  const all = useActivities();
  const [showMap, setShowMap] = useState(false);

  const profile = useMemo(
    () => (activity && track ? buildProfile(track, SPORTS[activity.sport].pace) : null),
    [activity, track],
  );
  const records = useMemo(
    () => (activity && all ? new Map(personalBests(all, activity.sport).map((b) => [b.distanceM, b.activityId])) : new Map()),
    [activity, all],
  );

  if (activity === undefined || track === undefined || !gear) return <Page title="Actividad" back="/history">{null}</Page>;
  if (activity === null) {
    return (
      <Page title="Actividad" back="/history">
        <div className="empty">Esta actividad ya no existe.</div>
      </Page>
    );
  }

  const pace = SPORTS[activity.sport].pace;
  const update = (changes: Partial<Activity>) => db.activities.update(id, changes);

  const menu = async () => {
    const choice = await actionSheet({
      title: activity.name,
      actions: [
        { id: 'rename', label: 'Cambiar nombre', icon: 'edit' },
        { id: 'sport', label: 'Cambiar deporte', icon: 'swap' },
        { id: 'notes', label: activity.notes ? 'Editar nota' : 'Añadir nota', icon: 'info' },
        { id: 'delete', label: 'Eliminar actividad', icon: 'trash', danger: true },
      ],
    });
    if (choice === 'rename') {
      const name = await promptDialog({ title: 'Nombre de la actividad', initial: activity.name });
      if (name) await update({ name });
    } else if (choice === 'sport') {
      const sport = await actionSheet<Sport>({
        title: 'Deporte',
        actions: (Object.keys(SPORTS) as Sport[]).map((s) => ({ id: s, label: SPORTS[s].label, selected: s === activity.sport })),
      });
      if (sport) await update({ sport });
    } else if (choice === 'notes') {
      const notes = await promptDialog({ title: 'Nota', initial: activity.notes ?? '', placeholder: 'Sensaciones, tiempo, ruta…' });
      if (notes) await update({ notes });
    } else if (choice === 'delete') {
      const ok = await confirmDialog({
        title: '¿Eliminar esta actividad?',
        message: 'Desaparecerá del historial, de los totales y de tus marcas. No se puede deshacer.',
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (ok) {
        await db.transaction('rw', db.activities, db.tracks, async () => {
          await db.activities.delete(id);
          await db.tracks.delete(id);
        });
        goBack('/history');
      }
    }
  };

  const available = gear.filter((g) => !g.retired || g.id === activity.gearId);

  return (
    <Page
      title={activity.name}
      back="/history"
      right={
        <button className="icon-btn" onClick={menu} aria-label="Opciones de la actividad">
          <Icon name="more" />
        </button>
      }
    >
      <p className="muted">
        {SPORTS[activity.sport].label} · {fmtDate(activity.startedAt)} · {fmtTime(activity.startedAt)}
      </p>
      {activity.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{activity.notes}</p>}

      <div className="stats">
        <Stat value={fmtDistance(activity.distanceM)} label="Distancia" />
        <Stat value={clock(activity.movingSec)} label="En movimiento" />
        <Stat value={fmtRate(activity)} label={rateLabel(activity)} />
        {activity.elevGainM !== undefined && <Stat value={`${fmtInt(activity.elevGainM)} m`} label="Desnivel +" />}
        {activity.avgHr !== undefined && <Stat value={`${activity.avgHr}`} label={`FC media${activity.maxHr ? ` · máx ${activity.maxHr}` : ''}`} />}
        <Stat value={clock(activity.elapsedSec)} label="Tiempo total" />
      </div>

      {track && (
        <div className="card route-card stack">
          {showMap ? (
            <Suspense fallback={<div className="route-map" />}>
              <RouteMap track={track} />
            </Suspense>
          ) : (
            <RouteTrace track={track} />
          )}
          <div className="row" style={{ padding: '0 8px 6px' }}>
            <div className="route-legend small muted grow" aria-hidden="true">
              <span>
                <i className="dot start" /> Inicio
              </span>
              <span>
                <i className="dot end" /> Fin
              </span>
            </div>
            <button className="btn sm" onClick={() => setShowMap(!showMap)}>
              {showMap ? 'Ver solo el trazado' : 'Ver sobre mapa'}
            </button>
          </div>
          {showMap && (
            <p className="small muted" style={{ padding: '0 8px 6px' }}>
              El mapa se descarga de OpenStreetMap y necesita conexión.
            </p>
          )}
        </div>
      )}

      {profile && profile.rate.length > 1 && (
        <div className="card stack">
          <h2>{pace ? 'Ritmo' : 'Velocidad'}</h2>
          <LineChart
            points={profile.rate}
            unit={pace ? '/km' : 'km/h'}
            title={pace ? 'Ritmo a lo largo de la actividad' : 'Velocidad a lo largo de la actividad'}
            format={pace ? (v) => fmtPace(v) : undefined}
            ticks={pace ? paceTicks : undefined}
            invert={pace}
            showLast={false}
          />
          {pace && <p className="small muted">Más arriba es más rápido. Las paradas largas se recortan en la gráfica.</p>}
        </div>
      )}
      {profile && profile.ele.length > 1 && (
        <div className="card stack">
          <h2>Altitud</h2>
          <LineChart points={profile.ele} unit="m" title="Altitud a lo largo de la actividad" showLast={false} />
        </div>
      )}
      {profile && profile.hr.length > 1 && (
        <div className="card stack">
          <h2>Pulsaciones</h2>
          <LineChart points={profile.hr} unit="ppm" title="Pulsaciones a lo largo de la actividad" showLast={false} />
        </div>
      )}

      {activity.splits.length > 0 && <Splits activity={activity} />}

      {activity.bests.length > 0 && (
        <>
          <h2 className="section-title">Mejores tramos</h2>
          <div className="list">
            {activity.bests.map((b) => (
              <div className="list-item" key={b.distanceM}>
                <span className="grow">
                  <span className="title">{BEST_LABELS[b.distanceM] ?? fmtDistance(b.distanceM)}</span>
                  {records.get(b.distanceM) === id && (
                    <span className="small" style={{ display: 'block', color: 'var(--accent)' }}>
                      Marca personal
                    </span>
                  )}
                </span>
                <span className="record-value">{clock(b.sec)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section-title">Material</h2>
      <div className="card stack">
        {available.length === 0 ? (
          <p className="muted">Aún no has añadido zapatillas ni bicis. Hazlo en Progreso → Cardio → Material.</p>
        ) : (
          <label className="field">
            <span>Usado en esta actividad</span>
            <select
              className="select"
              value={activity.gearId ?? ''}
              onChange={(e) => {
                if (e.target.value) void update({ gearId: e.target.value });
                else void db.activities.where('id').equals(id).modify((a) => delete a.gearId);
              }}
            >
              <option value="">Sin asignar</option>
              {available.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({GEAR_KINDS[g.kind]})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </Page>
  );
}
