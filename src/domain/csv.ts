import type { Exercise, Workout } from '../db/schema';

const HEADER = ['Fecha', 'Hora', 'Entreno', 'Ejercicio', 'Músculo', 'Serie', 'Tipo', 'Peso (kg)', 'Reps', 'Segundos', 'Metros', 'RPE', 'Nota'];
const TYPES = { normal: 'Normal', warmup: 'Calentamiento', dropset: 'Drop set', failure: 'Al fallo' };

const cell = (v: string | number | undefined): string => {
  if (v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  // Un texto que empieza por = + - @ se interpretaría como fórmula al abrirlo.
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * Todas las series en una tabla, una por fila, de la más antigua a la más reciente.
 * Punto y coma y coma decimal: es lo que esperan Excel y Numbers en español.
 */
export function workoutsToCsv(workouts: Workout[], exercises: Map<string, Exercise>): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const rows: string[] = [HEADER.join(';')];
  const done = workouts.filter((w) => w.status === 'done').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const w of done) {
    const d = new Date(w.startedAt);
    const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    const time = `${p(d.getHours())}:${p(d.getMinutes())}`;
    for (const e of w.exercises) {
      const ex = exercises.get(e.exerciseId);
      e.sets.forEach((s, i) => {
        rows.push(
          [date, time, w.name, ex?.name ?? 'Ejercicio eliminado', ex?.muscle, i + 1, TYPES[s.type], s.weightKg, s.reps, s.durationSec, s.distanceM, s.rpe, e.notes]
            .map(cell)
            .join(';'),
        );
      });
    }
  }
  // La marca inicial (BOM) hace que Excel reconozca los acentos.
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
