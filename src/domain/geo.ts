import type { Sport } from '../db/schema';

/** Punto de un recorrido tal como viene del archivo. */
export interface RawPoint {
  /** Milisegundos desde 1970 (UTC). */
  time: number;
  lat: number;
  lon: number;
  ele?: number;
  hr?: number;
  cad?: number;
}

const R = 6_371_008.8; // radio medio de la Tierra en metros
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Distancia en metros entre dos coordenadas (fórmula del haversine). */
export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Por debajo de esta velocidad (m/s) un tramo se considera parado. Son umbrales propios:
 * el tiempo en movimiento no coincidirá exactamente con el de Garmin o Strava.
 */
export const MIN_MOVING_SPEED: Record<Sport, number> = { run: 0.6, ride: 1.0, walk: 0.3, hike: 0.3, other: 0.3 };

/** Un salto de altitud menor que esto se trata como ruido al sumar el desnivel. */
export const ELEVATION_THRESHOLD_M = 3;

export interface Series {
  /** Segundos transcurridos desde el inicio en cada punto. */
  t: number[];
  /** Segundos en movimiento acumulados. */
  moving: number[];
  /** Metros acumulados. */
  d: number[];
  /** Desnivel positivo acumulado (solo si hay altitud). */
  gain?: number[];
}

/** Calcula las series acumuladas de un recorrido. Los puntos deben venir ordenados por tiempo. */
export function accumulate(points: RawPoint[], sport: Sport): Series {
  const n = points.length;
  const t = new Array<number>(n).fill(0);
  const moving = new Array<number>(n).fill(0);
  const d = new Array<number>(n).fill(0);
  const hasEle = n > 0 && points.every((p) => p.ele !== undefined);
  const gain = hasEle ? new Array<number>(n).fill(0) : undefined;
  const minSpeed = MIN_MOVING_SPEED[sport];
  let ref = hasEle ? points[0].ele! : 0;

  for (let i = 1; i < n; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dt = Math.max(0, (b.time - a.time) / 1000);
    const dd = haversine(a.lat, a.lon, b.lat, b.lon);
    t[i] = (b.time - points[0].time) / 1000;
    d[i] = d[i - 1] + dd;
    moving[i] = moving[i - 1] + (dt > 0 && dd / dt >= minSpeed ? dt : 0);
    if (gain) {
      // Histéresis: solo se suma cuando la subida respecto a la referencia supera el umbral.
      const ele = b.ele!;
      let add = 0;
      if (ele - ref >= ELEVATION_THRESHOLD_M) {
        add = ele - ref;
        ref = ele;
      } else if (ref - ele >= ELEVATION_THRESHOLD_M) {
        ref = ele;
      }
      gain[i] = gain[i - 1] + add;
    }
  }
  return { t, moving, d, gain };
}

/**
 * Valor de `ys` en la distancia `target`, interpolando entre puntos. `d` es creciente.
 * `from` permite continuar la búsqueda desde un índice anterior.
 */
export function valueAtDistance(d: number[], ys: number[], target: number, from = 0): { value: number; index: number } {
  let i = Math.max(1, from);
  while (i < d.length && d[i] < target) i++;
  if (i >= d.length) return { value: ys[ys.length - 1], index: d.length - 1 };
  const span = d[i] - d[i - 1];
  const f = span > 0 ? (target - d[i - 1]) / span : 0;
  return { value: ys[i - 1] + f * (ys[i] - ys[i - 1]), index: i };
}

/** Índices de como mucho `max` puntos repartidos por distancia, conservando el primero y el último. */
export function sampleIndices(d: number[], max: number): number[] {
  const n = d.length;
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const total = d[n - 1];
  const out = [0];
  let i = 0;
  for (let k = 1; k < max - 1; k++) {
    const target = (total * k) / (max - 1);
    while (i < n - 1 && d[i] < target) i++;
    if (i > out[out.length - 1]) out.push(i);
  }
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}
