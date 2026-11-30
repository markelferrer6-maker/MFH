import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Track } from '../db/schema';

/**
 * Dibujo del recorrido, sin mapa de fondo: funciona sin conexión.
 * Proyección plana con la longitud corregida por el coseno de la latitud,
 * suficiente para la extensión de una actividad.
 */
export function projectTrack(track: Pick<Track, 'lat' | 'lon'>, width: number, height: number, pad: number): [number, number][] {
  const { lat, lon } = track;
  const latMin = Math.min(...lat);
  const latMax = Math.max(...lat);
  const lonMin = Math.min(...lon);
  const lonMax = Math.max(...lon);
  const k = Math.cos((((latMin + latMax) / 2) * Math.PI) / 180);
  const w = Math.max((lonMax - lonMin) * k, 1e-9);
  const h = Math.max(latMax - latMin, 1e-9);
  const scale = Math.min((width - 2 * pad) / w, (height - 2 * pad) / h);
  const ox = (width - w * scale) / 2;
  const oy = (height - h * scale) / 2;
  return lat.map((la, i) => [ox + (lon[i] - lonMin) * k * scale, oy + (latMax - la) * scale]);
}

export function RouteTrace({
  track,
  width = 320,
  height = 220,
  thumb = false,
}: {
  track: Pick<Track, 'lat' | 'lon'>;
  width?: number;
  height?: number;
  /** Miniatura: trazo más fino y sin marcas de inicio y fin. */
  thumb?: boolean;
}) {
  const pts = projectTrack(track, width, height, thumb ? 5 : 16);
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [sx, sy] = pts[0];
  const [ex, ey] = pts[pts.length - 1];
  return (
    <svg className={`route${thumb ? ' thumb' : ''}`} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path className="route-line" d={d} />
      {!thumb && (
        <>
          {/* El fin va debajo y más grande: en un circuito cerrado coincide con el inicio y deben verse los dos. */}
          <circle className="route-end" cx={ex} cy={ey} r={9} />
          <circle className="route-start" cx={sx} cy={sy} r={5} />
        </>
      )}
    </svg>
  );
}

/** Miniatura del recorrido de una actividad; lo carga por su cuenta. */
export function RouteThumb({ id }: { id: string }) {
  const track = useLiveQuery(() => db.tracks.get(id), [id]);
  if (!track) return <span className="route-thumb" aria-hidden="true" />;
  return (
    <span className="route-thumb" aria-hidden="true">
      <RouteTrace track={track} width={60} height={48} thumb />
    </span>
  );
}
