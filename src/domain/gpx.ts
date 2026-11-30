import type { Sport } from '../db/schema';
import type { RawPoint } from './geo';

/**
 * Lectura de archivos GPX y TCX (los que exportan Garmin Connect y Strava).
 * Se leen con expresiones regulares, sin dependencias: los dos formatos son muy regulares
 * y así el mismo código funciona en el navegador y en las pruebas.
 */
export interface ParsedFile {
  format: 'gpx' | 'tcx';
  name?: string;
  /** Deporte indicado en el archivo, si se reconoce. */
  sport?: Sport;
  points: RawPoint[];
}

export class ActivityFileError extends Error {}

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};

const tag = (xml: string, name: string): string | undefined =>
  xml.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`))?.[1]?.trim();

const attr = (attrs: string, name: string): string | undefined =>
  attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`))?.[1];

const unescape = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/** Garmin y Strava escriben el deporte con palabras; algunos GPX antiguos de Strava, con un número. */
export function sportFromText(text: string | undefined): Sport | undefined {
  if (!text) return undefined;
  const t = text.toLowerCase();
  if (/run|carrera|correr|^9$/.test(t)) return 'run';
  if (/cycl|bik|ride|bici|^1$/.test(t)) return 'ride';
  if (/hik|sender|trek|^4$/.test(t)) return 'hike';
  if (/walk|camin|andar|^10$/.test(t)) return 'walk';
  return undefined;
}

function finish(points: RawPoint[], file: Omit<ParsedFile, 'points'>): ParsedFile {
  const valid = points
    .filter((p) => Number.isFinite(p.time) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180)
    .sort((a, b) => a.time - b.time);
  if (valid.length < 2) {
    throw new ActivityFileError('El archivo no tiene un recorrido con posición y hora en cada punto.');
  }
  return { ...file, points: valid };
}

export function parseGpx(xml: string): ParsedFile {
  const trk = tag(xml, 'trk') ?? xml;
  const points: RawPoint[] = [];
  const re = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const lat = num(attr(m[1], 'lat'));
    const lon = num(attr(m[1], 'lon'));
    const inner = m[2] ?? '';
    const time = Date.parse(tag(inner, 'time') ?? '');
    if (lat === undefined || lon === undefined) continue;
    const p: RawPoint = { time, lat, lon };
    const ele = num(tag(inner, 'ele'));
    const hr = num(tag(inner, 'hr'));
    const cad = num(tag(inner, 'cad'));
    if (ele !== undefined) p.ele = ele;
    if (hr !== undefined && hr > 0) p.hr = hr;
    if (cad !== undefined) p.cad = cad;
    points.push(p);
  }
  // El nombre y el tipo van antes del primer segmento del recorrido.
  const head = trk.split(/<trkseg\b/)[0];
  const name = tag(head, 'name');
  return finish(points, {
    format: 'gpx',
    name: name ? unescape(name) : undefined,
    sport: sportFromText(tag(head, 'type')),
  });
}

export function parseTcx(xml: string): ParsedFile {
  const points: RawPoint[] = [];
  const re = /<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const inner = m[1];
    const lat = num(tag(inner, 'LatitudeDegrees'));
    const lon = num(tag(inner, 'LongitudeDegrees'));
    const time = Date.parse(tag(inner, 'Time') ?? '');
    if (lat === undefined || lon === undefined) continue;
    const p: RawPoint = { time, lat, lon };
    const ele = num(tag(inner, 'AltitudeMeters'));
    const hr = num(tag(tag(inner, 'HeartRateBpm') ?? '', 'Value'));
    const cad = num(tag(inner, 'Cadence')) ?? num(tag(inner, 'RunCadence'));
    if (ele !== undefined) p.ele = ele;
    if (hr !== undefined && hr > 0) p.hr = hr;
    if (cad !== undefined) p.cad = cad;
    points.push(p);
  }
  const sportAttr = xml.match(/<Activity\b[^>]*\bSport\s*=\s*["']([^"']*)["']/)?.[1];
  const notes = tag(xml, 'Notes');
  return finish(points, { format: 'tcx', name: notes ? unescape(notes) : undefined, sport: sportFromText(sportAttr) });
}

/** Detecta el formato por el contenido y lee el archivo. Lanza ActivityFileError con un mensaje en español. */
export function parseActivityFile(text: string, fileName = ''): ParsedFile {
  if (/<gpx\b/i.test(text)) return parseGpx(text);
  if (/<TrainingCenterDatabase\b/i.test(text)) return parseTcx(text);
  if (/\.fit$/i.test(fileName) || text.slice(0, 16).includes('.FIT')) {
    throw new ActivityFileError('El formato FIT todavía no se admite. Exporta la actividad como GPX o TCX.');
  }
  throw new ActivityFileError('Formato no reconocido. Se admiten archivos GPX y TCX.');
}
