import {
  SPORTS,
  uid,
  type Activity,
  type BestEffort,
  type Split,
  type Sport,
  type Track,
} from '../db/schema';
import { accumulate, sampleIndices, valueAtDistance, type RawPoint, type Series } from './geo';
import type { ParsedFile } from './gpx';
import { weekStart } from './stats';

/** Distancias de las marcas personales, en metros. */
export const BEST_DISTANCES = [400, 1000, 5000, 10_000, 21_097.5, 42_195];

export const BEST_LABELS: Record<number, string> = {
  400: '400 m',
  1000: '1 km',
  5000: '5 km',
  10000: '10 km',
  21097.5: 'Media maratón',
  42195: 'Maratón',
};

/** Puntos que se guardan de cada recorrido: suficientes para el dibujo y las gráficas. */
export const TRACK_POINTS = 1200;

const round = (n: number, decimals: number): number => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
};

/** Deporte más probable según la velocidad media en movimiento (m/s), si el archivo no lo dice. */
export function guessSport(distanceM: number, movingSec: number): Sport {
  const speed = movingSec > 0 ? distanceM / movingSec : 0;
  if (speed > 5.5) return 'ride';
  if (speed >= 1.9) return 'run';
  return 'walk';
}

function meanHr(points: RawPoint[], t: number[], from: number, to: number): number | undefined {
  let sum = 0;
  let weight = 0;
  for (let i = Math.max(1, from); i <= to && i < points.length; i++) {
    const hr = points[i].hr;
    const dt = t[i] - t[i - 1];
    if (hr === undefined || dt <= 0) continue;
    sum += hr * dt;
    weight += dt;
  }
  return weight > 0 ? Math.round(sum / weight) : undefined;
}

/** Parciales por kilómetro, con tiempo en movimiento. El último recoge el resto si pasa de 50 m. */
export function computeSplits(points: RawPoint[], s: Series): Split[] {
  const total = s.d[s.d.length - 1];
  const out: Split[] = [];
  let prevMoving = 0;
  let prevGain = 0;
  let prevIndex = 0;
  for (let km = 1; (km - 1) * 1000 < total; km++) {
    const end = Math.min(km * 1000, total);
    const distanceM = end - (km - 1) * 1000;
    if (distanceM < 50 && km > 1) break;
    const at = valueAtDistance(s.d, s.moving, end, prevIndex);
    const split: Split = { km, distanceM: round(distanceM, 1), sec: round(at.value - prevMoving, 1) };
    if (s.gain) {
      const g = valueAtDistance(s.d, s.gain, end, prevIndex).value;
      split.elevGainM = round(g - prevGain, 1);
      prevGain = g;
    }
    const hr = meanHr(points, s.t, prevIndex + 1, at.index);
    if (hr !== undefined) split.avgHr = hr;
    out.push(split);
    prevMoving = at.value;
    prevIndex = at.index;
  }
  return out;
}

/**
 * Mejor tiempo transcurrido sobre una distancia dentro del recorrido (ventana deslizante).
 * Devuelve undefined si la actividad es más corta que la distancia.
 */
export function bestEffort(s: Series, distanceM: number): number | undefined {
  const { d, t } = s;
  const n = d.length;
  if (n < 2 || d[n - 1] < distanceM) return undefined;
  let best = Infinity;
  let j = 1;
  for (let i = 0; i < n; i++) {
    const target = d[i] + distanceM;
    if (target > d[n - 1] + 1e-6) break;
    while (j < n && d[j] < target) j++;
    if (j >= n) break;
    const span = d[j] - d[j - 1];
    const f = span > 0 ? (target - d[j - 1]) / span : 0;
    const tEnd = t[j - 1] + f * (t[j] - t[j - 1]);
    best = Math.min(best, tEnd - t[i]);
  }
  return Number.isFinite(best) ? best : undefined;
}

export function computeBests(s: Series): BestEffort[] {
  return BEST_DISTANCES.flatMap((distanceM) => {
    const sec = bestEffort(s, distanceM);
    return sec === undefined ? [] : [{ distanceM, sec: round(sec, 1) }];
  });
}

const partOfDay = (d: Date): string => {
  const h = d.getHours();
  if (h < 6) return 'de madrugada';
  if (h < 12) return 'por la mañana';
  if (h < 15) return 'a mediodía';
  if (h < 21) return 'por la tarde';
  return 'por la noche';
};

export const defaultName = (sport: Sport, start: Date): string => `${SPORTS[sport].label} ${partOfDay(start)}`;

/** Convierte un archivo leído en la actividad y su recorrido listos para guardar. */
export function buildActivity(file: ParsedFile, sportOverride?: Sport): { activity: Activity; track: Track } {
  const points = file.points;
  // Primera pasada con el umbral más bajo para estimar el deporte si el archivo no lo indica.
  const sport = sportOverride ?? file.sport ?? (() => {
    const rough = accumulate(points, 'walk');
    return guessSport(rough.d[rough.d.length - 1], rough.moving[rough.moving.length - 1]);
  })();
  const s = accumulate(points, sport);
  const last = points.length - 1;
  const start = new Date(points[0].time);
  const id = uid();

  const activity: Activity = {
    id,
    sport,
    name: file.name?.trim() || defaultName(sport, start),
    startedAt: start.toISOString(),
    elapsedSec: Math.round(s.t[last]),
    movingSec: Math.round(s.moving[last]),
    distanceM: round(s.d[last], 1),
    source: file.format,
    splits: computeSplits(points, s),
    bests: computeBests(s),
  };
  if (s.gain) activity.elevGainM = Math.round(s.gain[last]);
  const hrs = points.flatMap((p) => (p.hr !== undefined ? [p.hr] : []));
  if (hrs.length > 0) {
    const avg = meanHr(points, s.t, 1, last);
    if (avg !== undefined) activity.avgHr = avg;
    activity.maxHr = Math.max(...hrs);
  }
  const cads = points.flatMap((p) => (p.cad !== undefined && p.cad > 0 ? [p.cad] : []));
  if (cads.length > 0) activity.avgCadence = Math.round(cads.reduce((a, b) => a + b, 0) / cads.length);

  const idx = sampleIndices(s.d, TRACK_POINTS);
  const track: Track = {
    id,
    t: idx.map((i) => Math.round(s.t[i])),
    lat: idx.map((i) => round(points[i].lat, 5)),
    lon: idx.map((i) => round(points[i].lon, 5)),
    d: idx.map((i) => round(s.d[i], 1)),
  };
  if (s.gain) track.ele = idx.map((i) => round(points[i].ele!, 1));
  if (hrs.length > 0) track.hr = idx.map((i) => points[i].hr ?? 0);
  return { activity, track };
}

/** ¿Ya existe esta actividad? Misma hora de inicio (±2 min) y distancia parecida (±5 %). */
export function findDuplicate(candidate: Activity, existing: Activity[]): Activity | undefined {
  const start = Date.parse(candidate.startedAt);
  return existing.find(
    (a) =>
      Math.abs(Date.parse(a.startedAt) - start) <= 120_000 &&
      Math.abs(a.distanceM - candidate.distanceM) <= 0.05 * Math.max(a.distanceM, candidate.distanceM, 1),
  );
}

/* ---------- Totales y marcas ---------- */

export interface Totals {
  count: number;
  distanceM: number;
  movingSec: number;
  elevGainM: number;
}

export function totals(activities: Activity[], from: Date, to: Date, sport?: Sport): Totals {
  const out: Totals = { count: 0, distanceM: 0, movingSec: 0, elevGainM: 0 };
  const a = from.getTime();
  const b = to.getTime();
  for (const act of activities) {
    const t = Date.parse(act.startedAt);
    if (t < a || t >= b || (sport && act.sport !== sport)) continue;
    out.count++;
    out.distanceM += act.distanceM;
    out.movingSec += act.movingSec;
    out.elevGainM += act.elevGainM ?? 0;
  }
  return out;
}

export interface WeekDistance {
  start: Date;
  distanceM: number;
}

/** Distancia por semana (lunes a domingo) de las `weeks` últimas semanas hasta la actual. */
export function weeklyDistance(activities: Activity[], weeks: number, sport?: Sport, now = new Date()): WeekDistance[] {
  const current = weekStart(now);
  const out: WeekDistance[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(current);
    start.setDate(start.getDate() - i * 7);
    out.push({ start, distanceM: 0 });
  }
  const index = new Map(out.map((w, i) => [w.start.getTime(), i]));
  for (const act of activities) {
    if (sport && act.sport !== sport) continue;
    const i = index.get(weekStart(new Date(act.startedAt)).getTime());
    if (i !== undefined) out[i].distanceM += act.distanceM;
  }
  return out;
}

export interface PersonalBest {
  distanceM: number;
  sec: number;
  activityId: string;
  date: string;
}

/** Mejor tiempo de cada distancia entre todas las actividades de un deporte. */
export function personalBests(activities: Activity[], sport: Sport): PersonalBest[] {
  const best = new Map<number, PersonalBest>();
  for (const act of activities) {
    if (act.sport !== sport) continue;
    for (const b of act.bests) {
      const cur = best.get(b.distanceM);
      if (!cur || b.sec < cur.sec) best.set(b.distanceM, { distanceM: b.distanceM, sec: b.sec, activityId: act.id, date: act.startedAt });
    }
  }
  return BEST_DISTANCES.flatMap((d) => (best.has(d) ? [best.get(d)!] : []));
}

/** Metros acumulados por cada material. */
export function gearDistance(activities: Activity[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of activities) if (a.gearId) out.set(a.gearId, (out.get(a.gearId) ?? 0) + a.distanceM);
  return out;
}

/* ---------- Formato ---------- */

/** Ritmo en segundos por kilómetro. */
export const paceSecPerKm = (distanceM: number, sec: number): number => (distanceM > 0 ? sec / (distanceM / 1000) : 0);

/** Velocidad en km/h. */
export const speedKmh = (distanceM: number, sec: number): number => (sec > 0 ? distanceM / 1000 / (sec / 3600) : 0);
