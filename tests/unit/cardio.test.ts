import { describe, expect, it } from 'vitest';
import type { Activity } from '../../src/db/schema';
import {
  bestEffort,
  buildActivity,
  findDuplicate,
  gearDistance,
  guessSport,
  paceSecPerKm,
  personalBests,
  speedKmh,
  totals,
  weeklyDistance,
} from '../../src/domain/cardio';
import { accumulate, haversine, sampleIndices, type RawPoint } from '../../src/domain/geo';
import { ActivityFileError, parseActivityFile, sportFromText } from '../../src/domain/gpx';

const M_PER_DEG = 111_195.08; // metros por grado de latitud con el radio usado en geo.ts
const START = Date.parse('2026-01-10T08:00:00Z');

/** Recorrido hacia el norte por tramos de velocidad constante: [segundos, m/s, subida total en m]. */
function route(legs: [number, number, number?][], opts: { hr?: number } = {}): RawPoint[] {
  const points: RawPoint[] = [];
  let lat = 41.65;
  let ele = 200;
  let time = START;
  points.push({ time, lat, lon: -0.88, ele, ...(opts.hr ? { hr: opts.hr } : {}) });
  for (const [seconds, speed, climb = 0] of legs) {
    for (let i = 0; i < seconds; i++) {
      time += 1000;
      lat += speed / M_PER_DEG;
      ele += climb / seconds;
      points.push({ time, lat, lon: -0.88, ele, ...(opts.hr ? { hr: opts.hr } : {}) });
    }
  }
  return points;
}

describe('distancias', () => {
  it('haversine: un grado de latitud', () => {
    expect(haversine(41, -0.88, 42, -0.88)).toBeCloseTo(M_PER_DEG, 0);
    expect(haversine(41.65, -0.88, 41.65, -0.88)).toBe(0);
  });
});

describe('recorrido a ritmo constante (5 km a 5:00/km)', () => {
  const points = route([[1500, 1000 / 300]]);
  const { activity, track } = buildActivity({ format: 'gpx', points, sport: 'run' });

  it('distancia, tiempos y ritmo', () => {
    expect(activity.distanceM).toBeCloseTo(5000, 0);
    expect(activity.elapsedSec).toBe(1500);
    expect(activity.movingSec).toBe(1500);
    expect(paceSecPerKm(activity.distanceM, activity.movingSec)).toBeCloseTo(300, 0);
    expect(speedKmh(activity.distanceM, activity.movingSec)).toBeCloseTo(12, 1);
  });

  it('cinco parciales de 5:00', () => {
    expect(activity.splits).toHaveLength(5);
    for (const s of activity.splits) {
      expect(s.distanceM).toBeCloseTo(1000, 0);
      expect(s.sec).toBeCloseTo(300, 0);
    }
  });

  it('mejores tramos', () => {
    const byDistance = new Map(activity.bests.map((b) => [b.distanceM, b.sec]));
    expect(byDistance.get(400)).toBeCloseTo(120, 0);
    expect(byDistance.get(1000)).toBeCloseTo(300, 0);
    expect(byDistance.get(5000)).toBeCloseTo(1500, 0);
    expect(byDistance.has(10_000)).toBe(false);
  });

  it('guarda un recorrido simplificado y coherente', () => {
    expect(track.id).toBe(activity.id);
    expect(track.lat.length).toBeLessThanOrEqual(1200);
    expect(track.lat.length).toBe(track.t.length);
    expect(track.d[0]).toBe(0);
    expect(track.d[track.d.length - 1]).toBeCloseTo(5000, 0);
    expect(track.t[track.t.length - 1]).toBe(1500);
  });
});

describe('ritmo variable, paradas y desnivel', () => {
  it('el mejor kilómetro sale del tramo rápido', () => {
    // 2 km a 6:00/km y luego 2 km a 4:00/km
    const s = accumulate(route([[720, 1000 / 360], [480, 1000 / 240]]), 'run');
    expect(bestEffort(s, 1000)).toBeCloseTo(240, 0);
    expect(bestEffort(s, 5000)).toBeUndefined();
  });

  it('una parada cuenta en el tiempo transcurrido pero no en movimiento', () => {
    const points = route([[300, 3], [60, 0], [300, 3]]);
    const { activity } = buildActivity({ format: 'gpx', points, sport: 'run' });
    expect(activity.elapsedSec).toBe(660);
    expect(activity.movingSec).toBe(600);
    expect(activity.distanceM).toBeCloseTo(1800, 0);
  });

  it('suma el desnivel positivo e ignora el ruido de altitud', () => {
    const up = buildActivity({ format: 'gpx', points: route([[600, 3, 100], [600, 3, -100]]), sport: 'run' }).activity;
    expect(up.elevGainM).toBeGreaterThanOrEqual(96);
    expect(up.elevGainM).toBeLessThanOrEqual(100);
    const noisy = route([[600, 3]]).map((p, i) => ({ ...p, ele: 200 + (i % 2 === 0 ? 1 : -1) }));
    expect(buildActivity({ format: 'gpx', points: noisy, sport: 'run' }).activity.elevGainM).toBe(0);
  });

  it('sin altitud no hay desnivel; con pulsaciones calcula media y máxima', () => {
    const flat = route([[300, 3]], { hr: 150 }).map(({ ele: _ele, ...p }) => p);
    const { activity, track } = buildActivity({ format: 'tcx', points: flat, sport: 'run' });
    expect(activity.elevGainM).toBeUndefined();
    expect(track.ele).toBeUndefined();
    expect(activity.avgHr).toBe(150);
    expect(activity.maxHr).toBe(150);
    expect(activity.splits[0].avgHr).toBe(150);
  });

  it('deduce el deporte por la velocidad cuando el archivo no lo dice', () => {
    expect(buildActivity({ format: 'gpx', points: route([[600, 8]]) }).activity.sport).toBe('ride');
    expect(buildActivity({ format: 'gpx', points: route([[600, 3]]) }).activity.sport).toBe('run');
    expect(buildActivity({ format: 'gpx', points: route([[600, 1.3]]) }).activity.sport).toBe('walk');
    expect(guessSport(0, 0)).toBe('walk');
  });

  it('el muestreo conserva el primer y el último punto', () => {
    const d = Array.from({ length: 5000 }, (_, i) => i * 2);
    const idx = sampleIndices(d, 100);
    expect(idx[0]).toBe(0);
    expect(idx[idx.length - 1]).toBe(4999);
    expect(idx.length).toBeLessThanOrEqual(100);
  });
});

const GARMIN_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Garmin Connect" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata><time>2026-01-10T08:00:00.000Z</time></metadata>
  <trk>
    <name>Zaragoza Carrera &amp; series</name>
    <type>running</type>
    <trkseg>
      <trkpt lat="41.650000" lon="-0.880000"><ele>210.0</ele><time>2026-01-10T08:00:00.000Z</time><extensions><ns3:TrackPointExtension><ns3:hr>120</ns3:hr><ns3:cad>80</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
      <trkpt lat="41.650100" lon="-0.880000"><ele>210.4</ele><time>2026-01-10T08:00:04.000Z</time><extensions><ns3:TrackPointExtension><ns3:hr>130</ns3:hr><ns3:cad>82</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
      <trkpt lon="-0.880000" lat="41.650200"><ele>211.0</ele><time>2026-01-10T08:00:08.000Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const STRAVA_GPX = `<gpx creator="StravaGPX" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>Rodaje</name><type>cycling</type><trkseg>
<trkpt lat="41.65" lon="-0.88"><ele>200</ele><time>2026-01-11T09:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
<trkpt lat="41.6505" lon="-0.88"><ele>201</ele><time>2026-01-11T09:00:10Z</time></trkpt></trkseg></trk></gpx>`;

const TCX = `<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Running"><Id>2026-01-12T07:00:00Z</Id><Lap StartTime="2026-01-12T07:00:00Z"><Track>
<Trackpoint><Time>2026-01-12T07:00:00Z</Time><Position><LatitudeDegrees>41.65</LatitudeDegrees><LongitudeDegrees>-0.88</LongitudeDegrees></Position><AltitudeMeters>205.2</AltitudeMeters><DistanceMeters>0</DistanceMeters><HeartRateBpm><Value>128</Value></HeartRateBpm></Trackpoint>
<Trackpoint><Time>2026-01-12T07:00:03Z</Time><AltitudeMeters>205.3</AltitudeMeters></Trackpoint>
<Trackpoint><Time>2026-01-12T07:00:05Z</Time><Position><LatitudeDegrees>41.6501</LatitudeDegrees><LongitudeDegrees>-0.88</LongitudeDegrees></Position><AltitudeMeters>205.6</AltitudeMeters><HeartRateBpm><Value>133</Value></HeartRateBpm></Trackpoint>
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;

describe('lectura de archivos', () => {
  it('GPX de Garmin: nombre, deporte, puntos y extensiones', () => {
    const f = parseActivityFile(GARMIN_GPX, 'actividad.gpx');
    expect(f).toMatchObject({ format: 'gpx', name: 'Zaragoza Carrera & series', sport: 'run' });
    expect(f.points).toHaveLength(3);
    expect(f.points[0]).toEqual({ time: START, lat: 41.65, lon: -0.88, ele: 210, hr: 120, cad: 80 });
    expect(f.points[2]).toEqual({ time: START + 8000, lat: 41.6502, lon: -0.88, ele: 211 });
  });

  it('GPX de Strava: prefijo distinto en las extensiones', () => {
    const f = parseActivityFile(STRAVA_GPX);
    expect(f.sport).toBe('ride');
    expect(f.points[0].hr).toBe(140);
    expect(f.points[1].hr).toBeUndefined();
  });

  it('TCX: salta los puntos sin posición', () => {
    const f = parseActivityFile(TCX);
    expect(f).toMatchObject({ format: 'tcx', sport: 'run' });
    expect(f.points).toHaveLength(2);
    expect(f.points[1]).toMatchObject({ lat: 41.6501, ele: 205.6, hr: 133 });
  });

  it('reconoce el deporte escrito de varias formas', () => {
    expect(sportFromText('trail_running')).toBe('run');
    expect(sportFromText('9')).toBe('run');
    expect(sportFromText('Biking')).toBe('ride');
    expect(sportFromText('hiking')).toBe('hike');
    expect(sportFromText('walking')).toBe('walk');
    expect(sportFromText('yoga')).toBeUndefined();
  });

  it('rechaza con un mensaje claro lo que no puede leer', () => {
    expect(() => parseActivityFile('hola', 'x.txt')).toThrow(ActivityFileError);
    expect(() => parseActivityFile('....FIT....', 'carrera.fit')).toThrow('FIT');
    expect(() => parseActivityFile('<gpx><trk><trkseg></trkseg></trk></gpx>')).toThrow('recorrido');
  });
});

describe('totales, marcas y duplicados', () => {
  const act = (id: string, startedAt: string, km: number, sec: number, extra: Partial<Activity> = {}): Activity => ({
    id,
    sport: 'run',
    name: id,
    startedAt,
    elapsedSec: sec,
    movingSec: sec,
    distanceM: km * 1000,
    source: 'gpx',
    splits: [],
    bests: [{ distanceM: 1000, sec: sec / km }],
    ...extra,
  });
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 8).toISOString();
  const list = [
    act('a', at(2026, 11, 24), 5, 1500, { elevGainM: 40, gearId: 'z1' }),
    act('b', at(2026, 11, 26), 10, 3300, { gearId: 'z1' }),
    act('c', at(2026, 11, 18), 8, 2400),
    act('d', at(2026, 11, 25), 30, 3600, { sport: 'ride', gearId: 'b1' }),
  ];

  it('suma por periodo y deporte', () => {
    const t = totals(list, new Date(2026, 10, 23), new Date(2026, 10, 30), 'run');
    expect(t).toEqual({ count: 2, distanceM: 15_000, movingSec: 4800, elevGainM: 40 });
    expect(totals(list, new Date(2026, 10, 23), new Date(2026, 10, 30)).count).toBe(3);
  });

  it('distancia por semana', () => {
    const w = weeklyDistance(list, 2, 'run', new Date(2026, 10, 27));
    expect(w.map((x) => x.distanceM)).toEqual([8000, 15_000]);
  });

  it('marcas personales por deporte', () => {
    const pbs = personalBests(list, 'run');
    expect(pbs).toEqual([{ distanceM: 1000, sec: 300, activityId: 'a', date: at(2026, 11, 24) }]);
    expect(personalBests(list, 'walk')).toEqual([]);
  });

  it('kilómetros por material', () => {
    expect(Object.fromEntries(gearDistance(list))).toEqual({ z1: 15_000, b1: 30_000 });
  });

  it('detecta la misma actividad importada dos veces', () => {
    const again = act('x', new Date(Date.parse(at(2026, 11, 24)) + 30_000).toISOString(), 5.02, 1500);
    expect(findDuplicate(again, list)?.id).toBe('a');
    const other = act('y', at(2026, 11, 24), 12, 1500);
    expect(findDuplicate(other, list)).toBeUndefined();
  });
});
