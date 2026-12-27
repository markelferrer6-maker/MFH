import { useState } from 'react';
import { FIELD_LABELS, TYPE_FIELDS, type Exercise, type SetField, type Workout, type WorkoutExercise, type WorkoutSet } from '../db/schema';
import type { Line } from '../domain/coach';
import { nextPending, setPosition, type SetRef } from '../domain/workout';
import { clock, setSummary } from '../lib/format';
import { imagesFor } from '../lib/exerciseImages';
import { restTimer } from '../lib/restTimer';
import { CoachLine } from '../ui/Coach';
import { openSheet } from '../ui/dialogs';
import { pickRest, pickRpe, restLabel, withRpe } from '../ui/ExerciseCard';
import { ExerciseImagesView } from '../ui/ExerciseHelp';
import { supersetInfo } from '../ui/ExerciseList';
import { Icon } from '../ui/Icon';
import { bump } from '../ui/Keypad';
import { RestRing, useRest } from '../ui/RestRing';
import { SetKeypad, stepFor, withValue } from '../ui/SetKeypad';

const comma = (n: number): string => String(n).replace('.', ',');

/** Un ejercicio a pantalla completa: qué toca, con cuánto, y un solo botón grande. */
export function GuidedWorkout({
  workout,
  exercises,
  next,
  onItems,
  onToggle,
  onGoTo,
  onFinish,
  onList,
  line,
  coachName,
}: {
  workout: Workout;
  exercises: Map<string, Exercise>;
  /** La serie que toca. undefined: está todo hecho. */
  next: SetRef | undefined;
  onItems: (items: WorkoutExercise[]) => void;
  /** Devuelve false si a la serie le faltan datos. */
  onToggle: (ref: SetRef) => boolean;
  /** Cambia de ejercicio: la siguiente serie se busca a partir de él. */
  onGoTo: (exerciseIndex: number) => void;
  onFinish: () => void;
  onList: () => void;
  /** Comentario del entrenador sobre la última serie. */
  line?: Line;
  coachName: string;
}) {
  // Serie elegida a mano; si no, la que toca.
  const [picked, setPicked] = useState<SetRef | null>(null);
  const [field, setField] = useState<SetField | null>(null);
  const rest = useRest();

  const items = workout.exercises;
  const valid = picked && items[picked.exerciseIndex]?.sets[picked.setIndex] ? picked : null;
  const ref = valid ?? next;

  const goTo = (i: number) => {
    setField(null);
    const pending = items[i].sets.findIndex((s) => !s.done);
    // En un ejercicio ya hecho se enseña su última serie, para poder corregirla.
    setPicked({ exerciseIndex: i, setIndex: pending >= 0 ? pending : Math.max(0, items[i].sets.length - 1) });
    onGoTo(i);
  };

  if (items.length === 0) {
    return (
      <div className="card hero stack">
        <h2>Entreno vacío</h2>
        <p className="muted">Añade el primer ejercicio desde la lista.</p>
        <button className="btn primary block lg" onClick={onList}>
          <Icon name="plus" size={18} /> Añadir ejercicios
        </button>
      </div>
    );
  }

  const strip = (
    <div className="guided-strip" role="group" aria-label="Ejercicios">
      {items.map((e, i) => {
        const n = e.sets.filter((s) => s.done).length;
        const on = ref?.exerciseIndex === i;
        return (
          <button
            key={i}
            className={`seg${on ? ' on' : ''}`}
            onClick={() => goTo(i)}
            aria-current={on ? 'step' : undefined}
            aria-label={`${exercises.get(e.exerciseId)?.name ?? 'Ejercicio'}: ${n} de ${e.sets.length} series`}
          >
            <span style={{ width: `${e.sets.length > 0 ? (n / e.sets.length) * 100 : 0}%` }} />
          </button>
        );
      })}
    </div>
  );

  if (!ref) {
    return (
      <>
        {strip}
        <div className="card hero stack guided-end">
          <span className="end-badge">
            <Icon name="check" size={44} />
          </span>
          <h2>Todo hecho</h2>
          <p className="muted">Has completado todas las series de hoy.</p>
          {line && <CoachLine line={line} name={coachName} />}
          <button className="btn primary block lg" onClick={onFinish}>
            Terminar entreno
          </button>
          <button className="btn block" onClick={onList}>
            Añadir algo más
          </button>
        </div>
      </>
    );
  }

  const item = items[ref.exerciseIndex];
  const set = item.sets[ref.setIndex];
  const exercise = exercises.get(item.exerciseId);
  const name = exercise?.name ?? 'Ejercicio eliminado';
  const type = exercise?.type ?? 'weight_reps';
  const fields = TYPE_FIELDS[type];
  const images = imagesFor(exercise);
  const superset = supersetInfo(items)[ref.exerciseIndex];

  const setItem = (next: WorkoutExercise) => onItems(items.map((x, i) => (i === ref.exerciseIndex ? next : x)));
  const setSet = (next: WorkoutSet) => setItem({ ...item, sets: item.sets.map((s, j) => (j === ref.setIndex ? next : s)) });

  const toggle = () => {
    if (!onToggle(ref)) {
      setField(fields.find((f) => set[f] === undefined && set.hint?.[f] === undefined) ?? fields[0]);
      return;
    }
    setField(null);
    // Al marcar se avanza solo; al desmarcar se sigue en la misma serie.
    setPicked(set.done ? ref : null);
  };

  // Qué viene después de la serie que se está viendo.
  const after = nextPending(
    {
      ...workout,
      exercises: items.map((x, i) =>
        i === ref.exerciseIndex ? { ...x, sets: x.sets.map((s, j) => (j === ref.setIndex ? { ...s, done: true } : s)) } : x,
      ),
    },
    ref.exerciseIndex,
  );
  const later = !after
    ? 'terminar'
    : after.exerciseIndex === ref.exerciseIndex
      ? setPosition(item.sets, after.setIndex).toLowerCase()
      : (exercises.get(items[after.exerciseIndex].exerciseId)?.name ?? 'otro ejercicio');

  let n = 0;
  return (
    <>
      {strip}
      <section className="card guided" aria-label={name}>
        {rest ? (
          <div className={`guided-rest${rest.finished ? ' finished' : ''}`} role="timer" aria-label="Descanso">
            <RestRing rest={rest} large />
            <div className="row guided-rest-actions">
              {!rest.finished && (
                <button className="btn sm" onClick={() => restTimer.add(-15)} aria-label="Quitar 15 segundos">
                  −15 s
                </button>
              )}
              <button className="btn sm" onClick={() => restTimer.stop()}>
                {rest.finished ? 'Cerrar' : 'Saltar'}
              </button>
              {!rest.finished && (
                <button className="btn sm" onClick={() => restTimer.add(15)} aria-label="Añadir 15 segundos">
                  +15 s
                </button>
              )}
            </div>
          </div>
        ) : images && exercise ? (
          <button
            className="guided-photo"
            onClick={() => openSheet(name, <ExerciseImagesView exercise={exercise} />)}
            aria-label={`Ver cómo se hace: ${name}`}
          >
            {/* Las dos posiciones se alternan para que se entienda el movimiento. */}
            <img key={images.start} src={images.start} width={480} height={320} alt="" />
            <img key={images.end} className="end" src={images.end} width={480} height={320} alt="" />
          </button>
        ) : null}

        {line && <CoachLine line={line} name={coachName} />}

        <div className="guided-title">
          {superset && (
            <div className="ss-label" style={{ ['--ss' as string]: superset.color }}>
              <span className="ss-dot" />
              {superset.label}
            </div>
          )}
          <h2>{name}</h2>
          {item.notes && <p className="small muted">{item.notes}</p>}
        </div>

        <div className="guided-sets" role="group" aria-label="Series">
          {item.sets.map((s, j) => {
            const label = s.type === 'warmup' ? 'C' : s.type === 'dropset' ? 'D' : s.type === 'failure' ? 'F' : String(++n);
            const on = j === ref.setIndex;
            return (
              <button
                key={j}
                className={`set-pill${s.done ? ' done' : ''}${on ? ' on' : ''}`}
                aria-current={on ? 'step' : undefined}
                aria-label={`${setPosition(item.sets, j)}${s.done ? ', hecha' : ''}`}
                onClick={() => {
                  setField(null);
                  setPicked({ ...ref, setIndex: j });
                }}
              >
                {s.done ? <Icon name="check" size={18} /> : label}
              </button>
            );
          })}
        </div>

        <div className="guided-values">
          {fields.map((f) => {
            const k = { field: f, value: set[f], hint: set.hint?.[f], step: stepFor(f, item) };
            const shown = k.value ?? k.hint;
            return (
              <div className="guided-value" key={f}>
                <button className="step" onClick={() => setSet(withValue(set, f, bump(k, -1)))} aria-label={`Quitar ${comma(k.step)} ${FIELD_LABELS[f]}`}>
                  <Icon name="minus" />
                </button>
                <button
                  className={`value${k.value === undefined ? ' hinted' : ''}`}
                  onClick={() => setField(f)}
                  aria-label={`${FIELD_LABELS[f]}: ${shown !== undefined ? comma(shown) : 'vacío'}. Cambiar`}
                >
                  <b>{shown !== undefined ? (f === 'durationSec' && shown >= 60 ? clock(shown) : comma(shown)) : '–'}</b>
                  <span>{f === 'durationSec' && (shown ?? 0) >= 60 ? 'min' : FIELD_LABELS[f]}</span>
                </button>
                <button className="step" onClick={() => setSet(withValue(set, f, bump(k, 1)))} aria-label={`Añadir ${comma(k.step)} ${FIELD_LABELS[f]}`}>
                  <Icon name="plus" />
                </button>
              </div>
            );
          })}
        </div>

        <p className="small muted guided-prev">
          {setPosition(item.sets, ref.setIndex)}
          {set.prev && (
            <>
              {' · '}última vez <b>{setSummary(set.prev, type)}</b>
            </>
          )}
        </p>

        <button className={`btn block guided-main${set.done ? '' : ' primary'}`} onClick={toggle}>
          <Icon name={set.done ? 'refresh' : 'check'} size={24} /> {set.done ? 'Desmarcar serie' : 'Serie hecha'}
        </button>

        <div className="guided-foot">
          <button
            className="chip"
            onClick={async () => {
              const sec = await pickRest(item.restSeconds);
              if (sec !== undefined) setItem({ ...item, restSeconds: sec });
            }}
            aria-label={`Descanso: ${restLabel(item.restSeconds)}`}
          >
            <Icon name="timer" size={16} />
            {restLabel(item.restSeconds)}
          </button>
          <button
            className="chip"
            onClick={async () => {
              const rpe = await pickRpe(set.rpe);
              if (rpe !== undefined) setSet(withRpe(set, rpe));
            }}
          >
            RPE {set.rpe !== undefined ? comma(set.rpe) : '–'}
          </button>
          <span className="small muted ellipsis">Después: {later}</span>
        </div>
      </section>

      {field && (
        <SetKeypad
          exercise={exercise}
          item={item}
          setIndex={ref.setIndex}
          field={field}
          active
          doneLabel={set.done ? 'Listo' : 'Hecha'}
          onField={setField}
          onSet={setSet}
          onNextSet={() => setField(null)}
          onDone={() => (set.done ? setField(null) : toggle())}
          onClose={() => setField(null)}
        />
      )}
    </>
  );
}
