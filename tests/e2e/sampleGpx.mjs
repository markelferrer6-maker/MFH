/**
 * Genera un GPX inventado con la estructura de Garmin Connect: un circuito con forma
 * irregular, ritmo variable, algo de desnivel y pulsaciones. Solo para pruebas.
 */
export function sampleGpx({ start, km, paceSec, name, type = 'running', lat = 41.6488, lon = -0.8891, seed = 1 }) {
  const M_PER_DEG = 111_195;
  const total = km * 1000;
  let rnd = seed;
  const noise = () => {
    rnd = (rnd * 16807) % 2147483647;
    return rnd / 2147483647 - 0.5;
  };
  // Forma del circuito a alta resolución, escalada para que su longitud sea la pedida.
  const N = 4000;
  const shape = (angle) => {
    const r = 1 + 0.25 * Math.sin(3 * angle) + 0.1 * Math.cos(5 * angle);
    return [r * (Math.cos(angle) - 1), r * Math.sin(angle)];
  };
  const xs = [];
  const cum = [0];
  for (let i = 0; i <= N; i++) {
    xs.push(shape((2 * Math.PI * i) / N));
    if (i > 0) cum.push(cum[i - 1] + Math.hypot(xs[i][0] - xs[i - 1][0], xs[i][1] - xs[i - 1][1]));
  }
  const scale = total / cum[N];
  const points = [];
  let t = start.getTime();
  let dist = 0;
  let i = 0;
  const step = 5; // segundos entre puntos
  while (dist < total) {
    const f = dist / total;
    // Ritmo: empieza suave, acelera y afloja al final; pequeñas variaciones.
    const speed = (1000 / paceSec) * (0.94 + 0.12 * Math.sin(Math.PI * f) + 0.04 * noise());
    while (i < N && cum[i + 1] * scale < dist) i++;
    const [x, y] = xs[i];
    const angle = (2 * Math.PI * i) / N;
    const la = lat + (y * scale) / M_PER_DEG;
    const lo = lon + (x * scale) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180));
    const ele = 210 + 28 * Math.sin(angle) ** 2 + 6 * Math.sin(7 * angle);
    const hr = Math.round(128 + 32 * Math.min(1, f * 4) + 6 * Math.sin(Math.PI * f) + 3 * noise());
    points.push(
      `      <trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"><ele>${ele.toFixed(1)}</ele><time>${new Date(t).toISOString()}</time>` +
        `<extensions><ns3:TrackPointExtension><ns3:hr>${hr}</ns3:hr><ns3:cad>${type === 'running' ? 84 : 78}</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>`,
    );
    dist += speed * step;
    t += step * 1000;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Garmin Connect" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata><time>${start.toISOString()}</time></metadata>
  <trk>
    <name>${name}</name>
    <type>${type}</type>
    <trkseg>
${points.join('\n')}
    </trkseg>
  </trk>
</gpx>
`;
}
