import { useEffect, useRef, type CSSProperties } from 'react';
import {
  FIELD_LABELS,
  SET_TYPE_LABELS,
  TYPE_FIELDS,
  type Exercise,
  type SetField,
  type SetType,
  type WorkoutExercise,
  type WorkoutSet,
} from '../db/schema';
import {
  applyProgression,
  defaultProgression,
  progressionLabel,
  progressionSummary,
  supportsProgression,
} from '../domain/progression';
import { STALL_SESSIONS } from '../domain/stats';
import { nextSet, pickValues } from '../domain/workout';
import { clock, setSummary } from '../lib/format';
import { actionSheet, openSheet } from './dialogs';
import { ExerciseThumb } from './ExerciseHelp';
import { Icon } from './Icon';
import { AutoTextarea } from './inputs';
import { ProgressionForm, StallInfo } from './Tools';

/**
 * active: entreno en curso (referencia de la última vez + marcar serie hecha)
 * edit:   corregir un entreno ya terminado (todas las series cuentan como hechas)
 * plan:   planificar una rutina (sin RPE ni marcas)
 */
export type CardMode = 'active' | 'edit' | 'plan';

export interface SupersetInfo {
  label: string;
  color: string;
}

const REST_PRESETS = [0, 15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300];
const RPE_VALUES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
const TYPE_SHORT: Record<SetType, string> = { normal: '', warmup: 'C', dropset: 'D', failure: 'F' };

const comma = (n: number): string => String(n).replace('.', ',');

/** Elige el RPE de una serie. undefined: se ha cerrado sin elegir; null: quitarlo. */
export async function pickRpe(current: number | undefined): Promise<number | null | undefined> {
  const choice = await actionSheet({
    title: 'RPE (esfuerzo percibido, 6-10)',
    grid: true,
    actions: [
      ...RPE_VALUES.map((v) => ({ id: String(v), label: comma(v), selected: current === v })),
      { id: 'none', label: 'Quitar' },
    ],
  });
  if (choice === undefined) return undefined;
  return choice === 'none' ? null : Number(choice);
}

/** La serie con ese RPE, o sin él. */
export function withRpe(s: WorkoutSet, rpe: number | null): WorkoutSet {
  const { rpe: _old, ...rest } = s;
  return rpe === null ? rest : { ...rest, rpe };
}

export async function pickRest(current: number): Promise<number | undefined> {
  const choice = await actionSheet({
    title: 'Descanso tras cada serie',
    grid: true,
    actions: REST_PRESETS.map((sec) => ({ id: String(sec), label: sec === 0 ? 'No' : clock(sec), selected: current === sec })),
  });
  return choice === undefined ? undefined : Number(choice);
}

export const restLabel = (sec: number): string => (sec > 0 ? clock(sec) : 'Sin descanso');

export function ExerciseCard({
  exercise,
  item,
  mode,
  superset,
  autoProgression = false,
  stalled = 0,
  currentSet,
  editing,
  onChange,
  onEdit,
  onToggle,
  onRemoveSet,
  onMenu,
  onTitle,
}: {
  exercise: Exercise | undefined;
  item: WorkoutExercise;
  mode: CardMode;
  superset?: SupersetInfo;
  /** Si la progresión automática está activada en Ajustes. */
  autoProgression?: boolean;
  /** Sesiones seguidas sin superar la mejor marca. */
  stalled?: number;
  /** Serie que toca ahora, si está en este ejercicio. */
  currentSet?: number;
  /** Casilla abierta en el teclado. */
  editing?: { set: number; field: SetField };
  onChange: (item: WorkoutExercise) => void;
  onEdit: (setIndex: number, field: SetField) => void;
  onToggle?: (setIndex: number) => void;
  onRemoveSet: (setIndex: number) => void;
  onMenu: () => void;
  onTitle?: () => void;
}) {
  const type = exercise?.type ?? 'weight_reps';
  const fields = TYPE_FIELDS[type];
  const name = exercise?.name ?? 'Ejercicio eliminado';
  const showPrev = mode === 'active';
  const showRpe = mode !== 'plan';
  const showCheck = mode === 'active';

  // Progresión: al planificar una rutina se muestra la que se aplicará por defecto.
  const canProgress = mode !== 'edit' && supportsProgression(type);
  const progression =
    item.progression === undefined && mode === 'plan' && autoProgression
      ? defaultProgression(type, item.sets)
      : item.progression;
  const summary = mode === 'active' && progression ? progressionSummary(item.sets.filter((s) => !s.done)) : null;

  const editProgression = () =>
    openSheet(`Progresión · ${name}`, (close) => (
      <ProgressionForm
        value={progression}
        type={type}
        onSave={(p) => {
          close();
          const next = { ...item, progression: p };
          onChange(mode === 'active' ? applyProgression(next, type) : next);
        }}
      />
    ));

  const columns = [
    '36px',
    showPrev ? 'minmax(0, 1.3fr)' : null,
    ...fields.map(() => 'minmax(0, 1fr)'),
    showRpe ? '40px' : null,
    showCheck ? '42px' : null,
  ]
    .filter(Boolean)
    .join(' ');

  const setAt = (i: number, s: WorkoutSet) => onChange({ ...item, sets: item.sets.map((x, j) => (j === i ? s : x)) });

  const setMenu = async (i: number) => {
    const s = item.sets[i];
    const choice = await actionSheet<SetType | 'delete'>({
      title: `Serie ${i + 1} · ${name}`,
      actions: [
        ...(Object.keys(SET_TYPE_LABELS) as SetType[]).map((t) => ({
          id: t,
          label: SET_TYPE_LABELS[t],
          selected: s.type === t,
        })),
        { id: 'delete', label: 'Eliminar serie', danger: true },
      ],
    });
    if (choice === undefined) return;
    if (choice === 'delete') onRemoveSet(i);
    else setAt(i, { ...s, type: choice });
  };

  const rpeMenu = async (i: number) => {
    const rpe = await pickRpe(item.sets[i].rpe);
    if (rpe !== undefined) setAt(i, withRpe(item.sets[i], rpe));
  };

  const restMenu = async () => {
    const sec = await pickRest(item.restSeconds);
    if (sec !== undefined) onChange({ ...item, restSeconds: sec });
  };

  const addSet = () => {
    const last = item.sets[item.sets.length - 1];
    let fresh: WorkoutSet;
    if (mode === 'active') fresh = nextSet(item.sets);
    else {
      fresh = {
        type: last && last.type !== 'warmup' ? last.type : 'normal',
        ...(last ? pickValues(last) : {}),
        done: mode === 'edit',
      };
    }
    onChange({ ...item, sets: [...item.sets, fresh] });
  };

  let number = 0;
  return (
    <section
      className={`card ex-card${superset ? ' in-superset' : ''}${currentSet !== undefined ? ' current' : ''}`}
      style={superset ? ({ '--ss': superset.color } as CSSProperties) : undefined}
      aria-label={name}
    >
      {superset && (
        <div className="ss-label">
          <span className="ss-dot" />
          {superset.label}
        </div>
      )}
      <div className="ex-head">
        <ExerciseThumb exercise={exercise} />
        <button className="ex-title ellipsis" onClick={onTitle} disabled={!onTitle || !exercise}>
          {name}
        </button>
        <button className="icon-btn" onClick={onMenu} aria-label={`Opciones de ${name}`}>
          <Icon name="more" />
        </button>
      </div>
      <AutoTextarea
        className="ex-notes"
        value={item.notes ?? ''}
        placeholder="Añadir nota…"
        label={`Nota de ${name}`}
        onChange={(text) => {
          const next = { ...item };
          if (text) next.notes = text;
          else delete next.notes;
          onChange(next);
        }}
      />
      <div className="ex-meta">
        <button className="chip" onClick={restMenu} aria-label={`Descanso: ${restLabel(item.restSeconds)}`}>
          <Icon name="timer" size={16} />
          {restLabel(item.restSeconds)}
        </button>
        {canProgress && (
          <button className="chip" onClick={editProgression} aria-label={`Progresión: ${progressionLabel(progression, type)}`}>
            <Icon name="chart" size={16} />
            {progressionLabel(progression, type)}
          </button>
        )}
        {mode === 'active' && stalled >= STALL_SESSIONS && (
          <button
            className="chip warn"
            onClick={() => openSheet('Estancamiento', <StallInfo sessions={stalled} name={name} />)}
          >
            Estancado
          </button>
        )}
      </div>
      {summary && summary.moreWeight + summary.moreReps > 0 && (
        <p className="small ex-goal">
          Objetivo de hoy:{' '}
          {[
            summary.moreWeight > 0 && `más peso en ${summary.moreWeight} ${summary.moreWeight === 1 ? 'serie' : 'series'}`,
            summary.moreReps > 0 && `una repetición más en ${summary.moreReps}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}

      <div className="set-grid" style={{ gridTemplateColumns: columns }}>
        <div className="set-head">Serie</div>
        {showPrev && <div className="set-head">Anterior</div>}
        {fields.map((f) => (
          <div className="set-head" key={f}>
            {FIELD_LABELS[f]}
          </div>
        ))}
        {showRpe && <div className="set-head">RPE</div>}
        {showCheck && <div className="set-head" aria-hidden="true" />}

        {item.sets.map((s, i) => {
          const label = s.type === 'normal' ? String(++number) : TYPE_SHORT[s.type];
          const isDone = mode === 'active' && s.done;
          return (
            <div className={`set-row${isDone ? ' done' : ''}${currentSet === i ? ' now' : ''}`} key={i}>
              <button
                className={`set-label ${s.type}`}
                onClick={() => setMenu(i)}
                aria-label={`Serie ${i + 1}, ${SET_TYPE_LABELS[s.type]}. Cambiar tipo o eliminar`}
              >
                {label}
              </button>
              {showPrev && <div className="set-prev">{s.prev ? setSummary(s.prev, type, true) : '—'}</div>}
              {fields.map((f) => (
                <SetCell
                  key={f}
                  label={`${FIELD_LABELS[f]}, serie ${i + 1} de ${name}`}
                  value={s[f]}
                  hint={mode === 'active' ? s.hint?.[f] : undefined}
                  on={editing?.set === i && editing.field === f}
                  onClick={() => onEdit(i, f)}
                />
              ))}
              {showRpe && (
                <button
                  className={`set-rpe${s.rpe !== undefined ? ' has' : ''}`}
                  onClick={() => rpeMenu(i)}
                  aria-label={`RPE de la serie ${i + 1}: ${s.rpe ?? 'sin indicar'}`}
                >
                  {s.rpe !== undefined ? comma(s.rpe) : '–'}
                </button>
              )}
              {showCheck && (
                <button
                  className="set-check"
                  onClick={() => onToggle?.(i)}
                  aria-pressed={s.done}
                  aria-label={`${s.done ? 'Desmarcar' : 'Marcar hecha'} la serie ${i + 1} de ${name}`}
                >
                  <Icon name="check" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button className="add-set" onClick={addSet}>
        <Icon name="plus" size={16} /> Añadir serie
      </button>
    </section>
  );
}

/** Casilla de peso, repeticiones, etc.: al tocarla se abre el teclado. */
function SetCell({
  label,
  value,
  hint,
  on,
  onClick,
}: {
  label: string;
  value: number | undefined;
  hint: number | undefined;
  on: boolean;
  onClick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [on]);
  const shown = value ?? hint;
  return (
    <button
      ref={ref}
      type="button"
      className={`set-input${value === undefined ? ' hinted' : ''}${on ? ' on' : ''}`}
      onClick={onClick}
      aria-label={`${label}: ${value !== undefined ? comma(value) : hint !== undefined ? `sugerido ${comma(hint)}` : 'vacío'}`}
    >
      {shown !== undefined ? comma(shown) : ''}
    </button>
  );
}
