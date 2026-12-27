import { TYPE_FIELDS, type Exercise, type SetField, type WorkoutExercise, type WorkoutSet } from '../db/schema';
import { platesPerSide } from '../domain/plates';
import { setPosition } from '../domain/workout';
import { setSummary } from '../lib/format';
import { useSettings } from '../lib/hooks';
import { openSheet } from './dialogs';
import { DEFAULT_STEP, Keypad } from './Keypad';
import { Stopwatch } from './Stopwatch';

export function withValue(s: WorkoutSet, field: SetField, v: number | undefined): WorkoutSet {
  const next = { ...s };
  if (v === undefined) delete next[field];
  else next[field] = v;
  return next;
}

export const stepFor = (field: SetField, item: WorkoutExercise): number =>
  field === 'weightKg' ? (item.progression?.increment ?? DEFAULT_STEP.weightKg) : DEFAULT_STEP[field];

const isBarbell = (name: string): boolean => /\(barra\)/i.test(name);

/** El teclado aplicado a una serie concreta: qué campos tiene, su sugerencia y su ayuda. */
export function SetKeypad({
  exercise,
  item,
  setIndex,
  field,
  active,
  doneLabel,
  onField,
  onSet,
  onNextSet,
  onDone,
  onClose,
}: {
  exercise: Exercise | undefined;
  item: WorkoutExercise;
  setIndex: number;
  field: SetField;
  /** En un entreno en curso se enseñan la sugerencia y la última vez. */
  active: boolean;
  doneLabel: string;
  onField: (field: SetField) => void;
  onSet: (set: WorkoutSet) => void;
  /** «Siguiente» en el último campo. */
  onNextSet: () => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const settings = useSettings();
  const set = item.sets[setIndex];
  if (!set) return null;
  const type = exercise?.type ?? 'weight_reps';
  const fields = TYPE_FIELDS[type];
  const name = exercise?.name ?? 'Ejercicio';
  const weight = set.weightKg ?? (active ? set.hint?.weightKg : undefined);
  const plates = field === 'weightKg' && isBarbell(name) && weight !== undefined && weight >= settings.plateBar ? platesPerSide(weight, settings.plateBar, settings.plates) : null;

  const extra =
    field === 'durationSec' ? (
      <button
        className="chip accent"
        onClick={() =>
          openSheet(`Cronómetro · ${name}`, (close) => (
            <Stopwatch
              onUse={(sec) => {
                close();
                onSet(withValue(set, 'durationSec', sec));
              }}
            />
          ))
        }
      >
        Usar cronómetro
      </button>
    ) : plates ? (
      <span>
        En cada lado: <b>{plates.perSide.length > 0 ? plates.perSide.map((p) => String(p).replace('.', ',')).join(' + ') : 'solo la barra'}</b>
        {plates.missing > 0 && ' (no llega exacto)'}
      </span>
    ) : active && set.prev ? (
      <span>
        Última vez: <b>{setSummary(set.prev, type)}</b>
      </span>
    ) : null;

  return (
    <Keypad
      key={`${setIndex}-${field}-${item.exerciseId}`}
      title={setPosition(item.sets, setIndex)}
      subtitle={name}
      fields={fields.map((f) => ({ field: f, value: set[f], hint: active ? set.hint?.[f] : undefined, step: stepFor(f, item) }))}
      active={field}
      extra={extra}
      doneLabel={doneLabel}
      onActive={onField}
      onChange={(f, v) => onSet(withValue(set, f, v))}
      onNext={() => {
        const next = fields[fields.indexOf(field) + 1];
        if (next) onField(next);
        else onNextSet();
      }}
      onDone={onDone}
      onClose={onClose}
    />
  );
}

