import { useEffect, useRef, useState } from 'react';
import type { Track } from '../db/schema';

/**
 * Mapa con zoom del recorrido sobre OpenStreetMap (Leaflet).
 * La librería y las imágenes del mapa solo se cargan al mostrar este componente, y las
 * imágenes no se guardan para usarlas sin conexión (lo prohíbe la norma de uso de OSM).
 */
export default function RouteMap({ track }: { track: Pick<Track, 'lat' | 'lon'> }) {
  const el = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void (async () => {
      try {
        const [{ default: L }] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
        if (cancelled || !el.current) return;
        const map = L.map(el.current, { zoomControl: true, attributionControl: true });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
        }).addTo(map);
        const line = track.lat.map((la, i): [number, number] => [la, track.lon[i]]);
        L.polyline(line, { color: '#0b0d10', weight: 7, opacity: 0.9 }).addTo(map);
        const route = L.polyline(line, { color: '#c6f432', weight: 4 }).addTo(map);
        L.circleMarker(line[line.length - 1], { radius: 8, color: '#0b0d10', weight: 2, fillColor: '#ffffff', fillOpacity: 1 }).addTo(map);
        L.circleMarker(line[0], { radius: 5, color: '#0b0d10', weight: 2, fillColor: '#c6f432', fillOpacity: 1 }).addTo(map);
        map.fitBounds(route.getBounds(), { padding: [18, 18] });
        dispose = () => map.remove();
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [track]);

  if (failed) return <p className="empty">No se pudo cargar el mapa. Comprueba la conexión.</p>;
  return <div ref={el} className="route-map" role="img" aria-label="Mapa del recorrido" />;
}
