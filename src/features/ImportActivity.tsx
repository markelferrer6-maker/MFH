import { useState } from 'react';
import { db } from '../db/db';
import { SPORTS, type Activity, type Sport, type Track } from '../db/schema';
import { buildActivity, findDuplicate } from '../domain/cardio';
import { ActivityFileError, parseActivityFile, type ParsedFile } from '../domain/gpx';
import { activitySummary } from '../lib/cardioFormat';
import { fmtDate, fmtTime } from '../lib/format';
import { navigate } from '../lib/router';
import { openSheet } from '../ui/dialogs';
import { Icon } from '../ui/Icon';

interface Candidate {
  file: string;
  parsed: ParsedFile;
  activity: Activity;
  track: Track;
  duplicate: boolean;
  include: boolean;
}

interface Failure {
  file: string;
  message: string;
}

/** Lee los archivos elegidos y abre la hoja de confirmación. */
export async function importActivityFiles(files: File[]): Promise<void> {
  const existing = await db.activities.toArray();
  const candidates: Candidate[] = [];
  const failures: Failure[] = [];
  for (const file of files) {
    try {
      const parsed = parseActivityFile(await file.text(), file.name);
      const built = buildActivity(parsed);
      // También es duplicado si el mismo archivo se ha elegido dos veces.
      const duplicate = Boolean(findDuplicate(built.activity, [...existing, ...candidates.map((c) => c.activity)]));
      candidates.push({ file: file.name, parsed, ...built, duplicate, include: !duplicate });
    } catch (e) {
      failures.push({
        file: file.name,
        message: e instanceof ActivityFileError ? e.message : 'No se pudo leer el archivo.',
      });
    }
  }
  await openSheet('Importar actividades', (close) => <ImportSheet initial={candidates} failures={failures} close={close} />);
}

function ImportSheet({ initial, failures, close }: { initial: Candidate[]; failures: Failure[]; close: () => void }) {
  const [items, setItems] = useState(initial);
  const [saving, setSaving] = useState(false);
  const chosen = items.filter((c) => c.include);

  const setSport = (i: number, sport: Sport) =>
    setItems(items.map((c, j) => (j === i ? { ...c, ...buildActivity(c.parsed, sport) } : c)));

  const save = async () => {
    setSaving(true);
    await db.transaction('rw', db.activities, db.tracks, async () => {
      await db.activities.bulkPut(chosen.map((c) => c.activity));
      await db.tracks.bulkPut(chosen.map((c) => c.track));
    });
    close();
    if (chosen.length === 1) navigate(`/activity/${chosen[0].activity.id}`);
  };

  return (
    <div className="stack">
      {items.map((c, i) => (
        <div className="card stack" key={c.file + i} style={{ gap: 10 }}>
          <label className="switch-row" style={{ minHeight: 0 }}>
            <span className="grow">
              <span className="title" style={{ display: 'block', fontWeight: 700 }}>
                {c.activity.name}
              </span>
              <span className="small muted">
                {fmtDate(c.activity.startedAt)} · {fmtTime(c.activity.startedAt)}
              </span>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={c.include}
              aria-label={`Importar ${c.activity.name}`}
              onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))}
            />
          </label>
          <div style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{activitySummary(c.activity)}</div>
          {c.duplicate && <p className="small" style={{ color: 'var(--warn)' }}>Parece que ya la tienes importada.</p>}
          <label className="field">
            <span>Deporte</span>
            <select className="select" value={c.activity.sport} onChange={(e) => setSport(i, e.target.value as Sport)}>
              {(Object.keys(SPORTS) as Sport[]).map((s) => (
                <option key={s} value={s}>
                  {SPORTS[s].label}
                </option>
              ))}
            </select>
          </label>
        </div>
      ))}
      {failures.map((f) => (
        <div className="card card-warn" key={f.file} role="alert">
          <b>{f.file}</b>
          <p className="small">{f.message}</p>
        </div>
      ))}
      {items.length === 0 && failures.length === 0 && <p className="sheet-msg">No has elegido ningún archivo.</p>}
      {items.length > 0 && (
        <button className="btn primary block lg" disabled={chosen.length === 0 || saving} onClick={save}>
          <Icon name="download" size={18} />
          {chosen.length === 1 ? 'Guardar actividad' : `Guardar ${chosen.length} actividades`}
        </button>
      )}
    </div>
  );
}
