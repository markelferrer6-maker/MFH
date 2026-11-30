import { SPORTS, type Activity } from '../db/schema';
import { paceSecPerKm, speedKmh } from '../domain/cardio';
import { clock, fmt1, fmtNum } from './format';

/** 5023 → "5,02 km"; 400 → "400 m" */
export function fmtDistance(m: number): string {
  return m >= 1000 ? `${fmtNum(Math.round(m / 10) / 100)} km` : `${Math.round(m)} m`;
}

export const fmtKm = (m: number): string => fmtNum(Math.round(m / 100) / 10);

/** Segundos por kilómetro → "5:12" */
export const fmtPace = (secPerKm: number): string => (secPerKm > 0 && Number.isFinite(secPerKm) ? clock(secPerKm) : '—');

/** Ritmo medio ("5:12 /km") o velocidad ("24,3 km/h") según el deporte. */
export function fmtRate(a: Pick<Activity, 'sport' | 'distanceM' | 'movingSec'>): string {
  return SPORTS[a.sport].pace
    ? `${fmtPace(paceSecPerKm(a.distanceM, a.movingSec))} /km`
    : `${fmt1(speedKmh(a.distanceM, a.movingSec))} km/h`;
}

export const rateLabel = (a: Pick<Activity, 'sport'>): string => (SPORTS[a.sport].pace ? 'Ritmo medio' : 'Velocidad media');

/** "5,02 km · 25:10 · 5:01 /km" */
export const activitySummary = (a: Activity): string =>
  [fmtDistance(a.distanceM), clock(a.movingSec), fmtRate(a)].join(' · ');
