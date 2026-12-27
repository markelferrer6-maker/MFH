import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState } from 'react';
import { MAIN_GROUPS, type Group, type Pattern } from '../data/movements';
import { db, setSetting } from '../db/db';
import { uid, type Routine } from '../db/schema';
import { DAY_NAMES, normalizePlan } from '../domain/plan';
import {
  alternatives,
  AVOIDABLE,
  buildProgram,
  candidates,
  CARDIO_MIN_MINUTES,
  DAY_OPTIONS,
  estimateMinutes,
  GOALS,
  isDemanding,
  MINUTE_OPTIONS,
  splitName,
  otherGear,
  rank,
  swapItem,
  toRoutines,
  wantsCardio,
  weeklyDays,
  WEEKDAYS,
  type Goal,
  type ProgramDay,
  type ProgramInput,
  type ProgramItem,
} from '../domain/program';
import { clock } from '../lib/format';
import { coachSettings, useDoneWorkouts, useSettings } from '../lib/hooks';
import { goBack, navigate } from '../lib/router';
import { CoachBubble, CoachFigure } from '../ui/Coach';
import { openSheet } from '../ui/dialogs';
import { ExerciseThumbImage } from '../ui/ExerciseHelp';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { toast } from '../ui/toast';
import { patchCoach } from './coachActions';
import { createPlace, setCurrentPlace, usePlaces } from './placeActions';
import { equipmentLabel } from './Places';

const FOCUS: Group[] = ['Pecho', 'Espalda', 'Hombros', 'Cuádriceps', 'Isquios y glúteos', 'Brazos', 'Abdominales'];
const GEAR: Record<ProgramInput['gear'], string> = { both: 'De todo', machine: 'Máquinas y poleas', free: 'Peso libre' };
const MAX_FOCUS = 2;

function Options<T extends string | number>({
  label,
  hint,
  options,
  selected,
  onPick,
  disabled,
}: {
  label: string;
  hint?: string;
  options: { id: T; label: string }[];
  selected: T[];
  onPick: (id: T) => void;
  disabled?: (id: T) => boolean;
}) {
  return (
    <div className="card stack">
      <div>
        <h2>{label}</h2>
        {hint && <p className="small muted">{hint}</p>}
      </div>
      <div className="chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.id}
            className={`chip pick${selected.includes(o.id) ? ' on' : ''}`}
            aria-pressed={selected.includes(o.id)}
            disabled={disabled?.(o.id)}
            onClick={() => onPick(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const toggle = <T,>(list: T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
const dose = (i: ProgramItem): string =>
  i.durationSec !== undefined
    ? i.sets === 1
      ? `${Math.round(i.durationSec / 60)} min`
      : `${i.sets} × ${clock(i.durationSec)}`
    : i.exercise.type === 'reps'
      ? `${i.sets} × ${i.repMin} o más`
      : `${i.sets} × ${i.repMin}–${i.repMax}`;

/** El entrenador pregunta, propone un programa y, si gusta, lo guarda como rutinas nuevas. */
export function ProgramBuilder() {
  const library = useLiveQuery(() => db.exercises.toArray(), []);
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), []);
  const history = useDoneWorkouts();
  const settings = useSettings();
  const coach = coachSettings(settings);
  const places = usePlaces();
  const { place } = places;
  const equipment = place?.equipment;
  const [edits, setEdits] = useState<Partial<ProgramInput>>({});
  const [program, setProgram] = useState<ProgramDay[] | null>(null);
  const [saved, setSaved] = useState<Routine[] | null>(null);
  const saving = useRef(false);
  const list = useMemo(() => candidates(library ?? [], history ?? [], equipment), [library, history, equipment]);

  if (!library || !routines || !history) return <Page title="Crear programa" back="/">{null}</Page>;

  const input: ProgramInput = {
    days: 3,
    minutes: 45,
    focus: [],
    avoid: [],
    gear: 'both',
    ...settings.program,
    goal: coach.goal,
    ...edits,
    ...(equipment ? { equipment } : {}),
  };
  const cardio = rank(list, 'cardio', 'both')[0];
  const demanding = new Set(list.filter(isDemanding).map((c) => c.exercise.id));
  const set = (patch: Partial<ProgramInput>) => setEdits({ ...edits, ...patch });
  const top = () => window.scrollTo(0, 0);

  /** Las respuestas se recuerdan para la próxima vez. */
  const remember = async () => {
    const { goal, equipment: _e, ...rest } = input;
    await setSetting('program', rest);
    if (goal !== coach.goal) await patchCoach({ goal });
  };
  const create = async () => {
    setProgram(buildProgram(input, library, history));
    top();
    await remember();
  };
  const editPlace = async (id: string | undefined) => {
    if (!id) return;
    // Al volver se sigue con las mismas respuestas.
    await remember();
    navigate(`/places/${id}`);
  };

  const removeItem = (d: number, k: number) =>
    setProgram((p) => p!.map((day, i) => (i !== d ? day : { ...day, items: day.items.filter((_, j) => j !== k) })));

  const swap = (d: number, k: number) => {
    const day = program![d];
    const item = day.items[k];
    const others = alternatives(list, day, k, input);
    void openSheet(`En vez de ${item.exercise.name}`, (close) => (
      <>
        {others.length === 0 && <p className="sheet-msg">No hay otro ejercicio para este movimiento.</p>}
        <div className="list">
          {others.map((c) => (
            <button
              className="list-item"
              key={c.exercise.id}
              onClick={() => {
                setProgram((p) => swapItem(p!, d, k, c, input));
                close();
              }}
            >
              <ExerciseThumbImage exercise={c.exercise} />
              <span className="grow">
                <span className="title">{c.exercise.name}</span>
                <span className="small muted" style={{ display: 'block' }}>
                  {c.sessions > 0 ? `Lo has hecho ${c.sessions} ${c.sessions === 1 ? 'vez' : 'veces'}` : isDemanding(c) ? 'Exige técnica o fuerza previa' : c.exercise.muscle}
                </span>
              </span>
            </button>
          ))}
        </div>
      </>
    ));
  };

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      const result = toRoutines(program!, {
        newId: uid,
        order: Math.max(-1, ...routines.map((r) => r.order)) + 1,
        history,
        takenNames: routines.map((r) => r.name),
        place: place?.name,
      });
      await db.transaction('rw', db.exercises, db.routines, async () => {
        await db.exercises.bulkAdd(result.exercises);
        await db.routines.bulkAdd(result.routines);
      });
      setSaved(result.routines);
      top();
    } finally {
      saving.current = false;
    }
  };

  if (saved) {
    const days = WEEKDAYS[saved.length] ?? saved.map((_, i) => i);
    const hasPlan = normalizePlan(settings.weekPlan, routines) !== null;
    const plan = Array.from({ length: 7 }, (_, d) => (days.includes(d) ? saved[days.indexOf(d)].id : null));
    const usePlan = async () => {
      const before = settings.weekPlan ?? null;
      await setSetting('weekPlan', plan);
      navigate('/', { replace: true });
      toast({ text: 'Plan semanal actualizado', icon: 'calendar', action: { label: 'Deshacer', run: () => void setSetting('weekPlan', before) } });
    };
    return (
      <Page title="Programa guardado" back="/" onBack={() => navigate('/', { replace: true })}>
        <div className="coach-stage">
          <CoachFigure pose="celebra" size="lg" />
          <CoachBubble>
            <p>
              {saved.length === 1 ? 'Tienes una rutina nueva' : `Tienes ${saved.length} rutinas nuevas`} en Inicio. Las que ya tenías siguen igual. ¿Las reparto así por la semana?
            </p>
          </CoachBubble>
        </div>
        <div className="list">
          {plan.map((id, d) => (
            <div className="list-item" key={d}>
              <span className="grow">{DAY_NAMES[d]}</span>
              <span className={id ? 'title' : 'muted'}>{saved.find((r) => r.id === id)?.name ?? 'Descanso'}</span>
            </div>
          ))}
        </div>
        {hasPlan && <p className="small muted">Sustituye a tu plan semanal de ahora. Se puede deshacer justo después.</p>}
        <button className="btn primary block lg" onClick={usePlan}>
          <Icon name="calendar" size={18} /> Usar este plan semanal
        </button>
        <button className="btn block" onClick={() => navigate('/', { replace: true })}>
          Ahora no
        </button>
      </Page>
    );
  }

  if (program) {
    const total = program.filter((d) => d.items.length > 0).length;
    const perWeek = weeklyDays(program);
    const short = MAIN_GROUPS.filter((g) => (perWeek.get(g) ?? 0) < 2).map((g) => g.toLowerCase());
    return (
      <Page title="Tu programa" back="/program" onBack={() => { setProgram(null); top(); }}>
        <div className="coach-stage">
          <CoachFigure pose="explica" size="lg" />
          <CoachBubble>
            <p>
              <b>{splitName(input.days)}</b>, {input.days} días.{' '}
              {short.length === 0
                ? 'Cada grupo grande se trabaja al menos dos veces por semana.'
                : `Ojo, ${place ? `con lo que hay en ${place.name}` : 'así'} se trabaja menos de dos veces por semana: ${short.join(', ')}.`}{' '}
              {place && `Todo se puede hacer en ${place.name}. `}
              Cambia o quita lo que quieras antes de guardar.
            </p>
          </CoachBubble>
        </div>
        {program.map((day, d) => (
          <section className="card stack program-day" key={d} aria-label={day.name}>
            <div className="row">
              <h2 className="grow">{day.name}</h2>
              {day.items.length > 0 && <span className="chip tag">≈ {estimateMinutes(day.items)} min</span>}
            </div>
            {day.items.length === 0 && <p className="muted">Sin ejercicios: este día no se guardará.</p>}
            {day.items.map((item, k) => (
              <div className="program-item" key={item.exercise.id}>
                <ExerciseThumbImage exercise={item.exercise} />
                <span className="grow">
                  <span className="title">{item.exercise.name}</span>
                  <span className="small muted">
                    {dose(item)}
                    {item.restSeconds > 0 && ` · pausa ${clock(item.restSeconds)}`}
                    {demanding.has(item.exercise.id) && <span className="demanding">Exige técnica o fuerza previa</span>}
                  </span>
                </span>
                <button className="icon-btn" onClick={() => swap(d, k)} aria-label={`Cambiar ${item.exercise.name}`}>
                  <Icon name="swap" size={20} />
                </button>
                <button className="icon-btn" onClick={() => removeItem(d, k)} aria-label={`Quitar ${item.exercise.name}`}>
                  <Icon name="close" size={20} />
                </button>
              </div>
            ))}
          </section>
        ))}
        {!place && otherGear(program, input.gear) && (
          <p className="small muted">
            Para algunos movimientos no tengo nada con el material que has elegido: ahí he puesto lo más parecido.
          </p>
        )}
        <p className="small muted">
          Series, repeticiones, descansos y tiempos son orientativos. Si es la primera vez que haces un ejercicio, empieza con un peso
          que controles y deja un par de repeticiones de margen.
        </p>
        <button className="btn primary block lg" onClick={save} disabled={total === 0}>
          Guardar {total === 1 ? '1 rutina' : `${total} rutinas`}
        </button>
      </Page>
    );
  }

  return (
    <Page title="Crear programa" back="/" onBack={() => goBack('/')}>
      <div className="coach-stage">
        <CoachFigure pose="hola" size="lg" />
        <CoachBubble>
          <p>Responde a esto y te preparo la semana entera. Uso primero los ejercicios que ya haces, para no perder tus pesos.</p>
        </CoachBubble>
      </div>
      <Options<Goal>
        label="Objetivo"
        hint={GOALS[input.goal].detail}
        options={(Object.keys(GOALS) as Goal[]).map((id) => ({ id, label: GOALS[id].label }))}
        selected={[input.goal]}
        onPick={(goal) => set({ goal })}
      />
      <Options label="Días por semana" hint={splitName(input.days)} options={DAY_OPTIONS.map((d) => ({ id: d as number, label: String(d) }))} selected={[input.days]} onPick={(days) => set({ days })} />
      <Options label="Minutos por sesión" options={MINUTE_OPTIONS.map((m) => ({ id: m as number, label: String(m) }))} selected={[input.minutes]} onPick={(minutes) => set({ minutes })} />
      <div className="card stack">
        <div>
          <h2>¿Dónde entrenas?</h2>
          <p className="small muted">
            {place ? `Solo usaré lo que hay en ${place.name}: ${equipmentLabel(place)}.` : 'Si tienes poco equipo, crea un sitio y marca lo que hay.'}
          </p>
        </div>
        <div className="chips" role="group" aria-label="¿Dónde entrenas?">
          <button className={`chip pick${place ? '' : ' on'}`} aria-pressed={!place} onClick={() => void setCurrentPlace(null)}>
            Gimnasio completo
          </button>
          {places.list.map((p) => (
            <button key={p.id} className={`chip pick${p === place ? ' on' : ''}`} aria-pressed={p === place} onClick={() => void setCurrentPlace(p.id)}>
              {p.name}
            </button>
          ))}
          <button className="chip pick" onClick={async () => editPlace(await createPlace())}>
            <Icon name="plus" size={16} /> Nuevo sitio
          </button>
        </div>
        {place && (
          <button className="btn soft block" onClick={() => void editPlace(place.id)}>
            <Icon name="edit" size={18} /> Cambiar el equipo de {place.name}
          </button>
        )}
      </div>
      {!place && (
        <Options<ProgramInput['gear']>
          label="Material"
          options={(Object.keys(GEAR) as ProgramInput['gear'][]).map((id) => ({ id, label: GEAR[id] }))}
          selected={[input.gear]}
          onPick={(gear) => set({ gear })}
        />
      )}
      {cardio && (
        <Options<string>
          label="¿Acabar con cardio?"
          hint={input.minutes < CARDIO_MIN_MINUTES ? `Con ${input.minutes} minutos no cabe.` : `Unos 10 minutos: ${cardio.exercise.name}.`}
          options={[
            { id: 'yes', label: 'Sí' },
            { id: 'no', label: 'No' },
          ]}
          selected={[wantsCardio(input) ? 'yes' : 'no']}
          disabled={() => input.minutes < CARDIO_MIN_MINUTES}
          onPick={(x) => set({ cardio: x === 'yes' })}
        />
      )}
      <Options<Group>
        label="¿Algo que priorizar?"
        hint="Opcional, hasta dos: tendrán más series si caben en tu tiempo."
        options={FOCUS.map((g) => ({ id: g, label: g }))}
        selected={input.focus}
        disabled={(g) => input.focus.length >= MAX_FOCUS && !input.focus.includes(g)}
        onPick={(g) => set({ focus: toggle(input.focus, g) })}
      />
      <Options<Pattern>
        label="¿Algo que evitar?"
        hint="Opcional: pondré otra cosa en su lugar. Si es por una lesión o un dolor, consúltalo antes con un profesional."
        options={(Object.keys(AVOIDABLE) as Pattern[]).map((p) => ({ id: p, label: AVOIDABLE[p]!.label }))}
        selected={input.avoid}
        onPick={(p) => set({ avoid: toggle(input.avoid, p) })}
      />
      <button className="btn primary block lg" onClick={create}>
        Crear programa
      </button>
    </Page>
  );
}
