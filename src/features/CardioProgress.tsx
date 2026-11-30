import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db, setSetting } from '../db/db';
import { GEAR_KINDS, SPORTS, uid, type Activity, type Gear, type GearKind, type Sport } from '../db/schema';
import { BEST_LABELS, gearDistance, paceSecPerKm, personalBests, totals, weeklyDistance } from '../domain/cardio';
import { weekStart } from '../domain/stats';
import { fmtKm, fmtPace } from '../lib/cardioFormat';
import { clock, fmtDate, fmtDateShort, fmtNum, parseNum } from '../lib/format';
import { useSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { BarChart } from '../ui/charts';
import { actionSheet, confirmDialog, openSheet, promptDialog } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { NumberInput } from '../ui/inputs';

function GearForm({ initial, onDone }: { initial?: Gear; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<GearKind>(initial?.kind ?? 'shoes');
  const [baseKm, setBaseKm] = useState<number | undefined>(initial?.baseKm);
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const gear: Gear = { ...(initial ?? { id: uid() }), name: name.trim(), kind };
        if (baseKm !== undefined && baseKm > 0) gear.baseKm = baseKm;
        else delete gear.baseKm;
        await db.gear.put(gear);
        onDone();
      }}
    >
      <label className="field">
        <span>Nombre</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Zapatillas azules" />
      </label>
      <div className="field">
        <span>Tipo</span>
        <div className="chips" role="group" aria-label="Tipo de material">
          {(Object.keys(GEAR_KINDS) as GearKind[]).map((k) => (
            <button type="button" key={k} className={`chip${k === kind ? ' on' : ''}`} aria-pressed={k === kind} onClick={() => setKind(k)}>
              {GEAR_KINDS[k]}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>Kilómetros que ya tenía (opcional)</span>
        <NumberInput className="input" label="Kilómetros previos" decimal value={baseKm} onChange={setBaseKm} />
      </label>
      <button className="btn primary block" type="submit" disabled={!name.trim()}>
        Guardar
      </button>
    </form>
  );
}

const editGear = (gear?: Gear): Promise<void> =>
  openSheet(gear ? 'Editar material' : 'Nuevo material', (close) => <GearForm initial={gear} onDone={close} />);

function GearCard({ activities }: { activities: Activity[] }) {
  const gear = useLiveQuery(() => db.gear.toArray(), []);
  const used = useMemo(() => gearDistance(activities), [activities]);
  if (!gear) return null;

  const menu = async (g: Gear) => {
    const choice = await actionSheet({
      title: g.name,
      actions: [
        { id: 'edit', label: 'Editar', icon: 'edit' },
        { id: 'retire', label: g.retired ? 'Volver a usar' : 'Retirar (ya no lo uso)', icon: 'swap' },
        { id: 'delete', label: 'Eliminar', icon: 'trash', danger: true },
      ],
    });
    if (choice === 'edit') await editGear(g);
    else if (choice === 'retire') await db.gear.put({ ...g, retired: !g.retired });
    else if (choice === 'delete') {
      const ok = await confirmDialog({
        title: `¿Eliminar ${g.name}?`,
        message: 'Las actividades que lo usaban se quedan sin material asignado.',
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (!ok) return;
      await db.transaction('rw', db.gear, db.activities, async () => {
        await db.activities.where('gearId').equals(g.id).modify((a) => delete a.gearId);
        await db.gear.delete(g.id);
      });
    }
  };

  return (
    <>
      <h3 className="section-title">Material</h3>
      {gear.length > 0 && (
        <div className="list">
          {gear.map((g) => (
            <button className="list-item" key={g.id} onClick={() => menu(g)} aria-label={`Opciones de ${g.name}`}>
              <span className="grow">
                <span className="title ellipsis" style={{ display: 'block' }}>
                  {g.name}
                </span>
                <span className="small muted">
                  {GEAR_KINDS[g.kind]}
                  {g.retired ? ' · retirado' : ''}
                </span>
              </span>
              <span className="record-value">{fmtKm((g.baseKm ?? 0) * 1000 + (used.get(g.id) ?? 0))} km</span>
            </button>
          ))}
        </div>
      )}
      <button className="btn block" onClick={() => editGear()}>
        <Icon name="plus" size={18} /> Añadir zapatillas o bici
      </button>
    </>
  );
}

/** Bloque de cardio de la pantalla de Progreso. */
export function CardioSection({ activities }: { activities: Activity[] }) {
  const settings = useSettings();
  const sports = useMemo(() => {
    const counts = new Map<Sport, number>();
    for (const a of activities) counts.set(a.sport, (counts.get(a.sport) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  }, [activities]);
  const [picked, setPicked] = useState<Sport | null>(null);
  const sport = picked && sports.includes(picked) ? picked : sports[0];

  if (activities.length === 0 || !sport) {
    return (
      <>
        <h2 className="section-title">Cardio</h2>
        <div className="card stack">
          <p className="muted">
            Aún no hay carreras ni salidas. Impórtalas en Historial → Importar, desde un archivo GPX o TCX exportado de
            Garmin Connect o de Strava.
          </p>
          <button className="btn block" onClick={() => navigate('/history', { replace: true })}>
            Ir a Historial
          </button>
        </div>
      </>
    );
  }

  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const week = totals(activities, weekStart(now), tomorrow, sport);
  const month = totals(activities, new Date(now.getFullYear(), now.getMonth(), 1), tomorrow, sport);
  const year = totals(activities, new Date(now.getFullYear(), 0, 1), tomorrow, sport);
  const weeks = weeklyDistance(activities, 12, sport, now);
  const goal = settings.cardioGoalKm?.[sport];
  const bests = personalBests(activities, sport);

  const editGoal = async () => {
    const choice = await actionSheet({
      title: `Objetivo semanal · ${SPORTS[sport].label}`,
      actions: [
        { id: 'set', label: goal === undefined ? 'Poner un objetivo' : 'Cambiar el objetivo', icon: 'edit' },
        goal !== undefined && { id: 'clear', label: 'Quitar el objetivo', icon: 'trash', danger: true },
      ],
    });
    const goals = { ...(settings.cardioGoalKm ?? {}) };
    if (choice === 'clear') {
      delete goals[sport];
      await setSetting('cardioGoalKm', goals);
    } else if (choice === 'set') {
      const text = await promptDialog({ title: 'Kilómetros por semana', initial: goal === undefined ? '' : String(goal).replace('.', ','), placeholder: '20' });
      const n = text === undefined ? undefined : parseNum(text);
      if (n !== undefined && n > 0) await setSetting('cardioGoalKm', { ...goals, [sport]: n });
    }
  };

  return (
    <>
      <h2 className="section-title">Cardio</h2>
      {sports.length > 1 && (
        <div className="chips" role="group" aria-label="Deporte">
          {sports.map((s) => (
            <button key={s} className={`chip${s === sport ? ' on' : ''}`} aria-pressed={s === sport} onClick={() => setPicked(s)}>
              {SPORTS[s].label}
            </button>
          ))}
        </div>
      )}
      <div className="stats">
        <div className="stat">
          <div className="value">{fmtKm(week.distanceM)} km</div>
          <div className="label">Esta semana</div>
        </div>
        <div className="stat">
          <div className="value">{fmtKm(month.distanceM)} km</div>
          <div className="label">Este mes</div>
        </div>
        <div className="stat">
          <div className="value">{fmtKm(year.distanceM)} km</div>
          <div className="label">Este año · {year.count} {year.count === 1 ? 'salida' : 'salidas'}</div>
        </div>
      </div>

      <div className="card stack">
        <div className="row">
          <h2 className="grow">Kilómetros por semana</h2>
          <button className="chip" onClick={editGoal}>
            {goal === undefined ? 'Sin objetivo' : `Objetivo: ${fmtNum(goal)} km`}
          </button>
        </div>
        <BarChart
          title={`Kilómetros por semana de ${SPORTS[sport].label.toLowerCase()}, últimas 12 semanas`}
          unitOne="km"
          unitMany="km"
          format={(v) => `${fmtNum(Math.round(v * 10) / 10)} km`}
          goal={goal}
          highlightLast
          bars={weeks.map((w, i) => ({
            key: String(w.start.getTime()),
            value: w.distanceM / 1000,
            axis: i % 3 === 2 ? fmtDateShort(w.start) : '',
            label: `Semana del ${fmtDateShort(w.start)}`,
          }))}
        />
      </div>

      {bests.length > 0 && (
        <>
          <h3 className="section-title">Marcas personales · {SPORTS[sport].label}</h3>
          <div className="list">
            {bests.map((b) => (
              <button className="list-item" key={b.distanceM} onClick={() => navigate(`/activity/${b.activityId}`)}>
                <span className="grow">
                  <span className="title">{BEST_LABELS[b.distanceM]}</span>
                  <span className="small muted" style={{ display: 'block' }}>
                    {fmtDate(b.date)}
                    {SPORTS[sport].pace ? ` · ${fmtPace(paceSecPerKm(b.distanceM, b.sec))} /km` : ''}
                  </span>
                </span>
                <span className="record-value">{clock(b.sec)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <GearCard activities={activities} />
    </>
  );
}
