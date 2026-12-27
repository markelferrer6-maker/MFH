import { useEffect, useMemo, useRef, useState } from 'react';
import { isAssisted } from '../data/movements';
import { db, setSetting } from '../db/db';
import type { ExerciseType, Workout, WorkoutExercise } from '../db/schema';
import { takeSnapshot } from '../db/snapshots';
import { liveLine, type Line } from '../domain/coach';
import { RECORD_LABELS, RECORD_UNITS, exerciseSessions, liveRecord } from '../domain/stats';
import {
  carryWeights,
  completeSet,
  doneSetCount,
  finishWorkout,
  mergeIntoRoutine,
  nextPending,
  structureDiffers,
  syncSlots,
  type SetRef,
} from '../domain/workout';
import { clock, fmt1, fmtDuration, fmtTime } from '../lib/format';
import { coachSettings, useDoneWorkouts, useExerciseMap, useNow, useSettings, useWakeLock } from '../lib/hooks';
import { restTimer } from '../lib/restTimer';
import { goBack, navigate } from '../lib/router';
import { actionSheet, confirmDialog, promptDialog } from '../ui/dialogs';
import { ExerciseList } from '../ui/ExerciseList';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { toast } from '../ui/toast';
import { GuidedWorkout } from './GuidedWorkout';

/** A partir de este tiempo sin marcar series se pregunta a qué hora terminó de verdad. */
const FORGOTTEN_MS = 30 * 60_000;

/** El tiempo transcurrido, aparte: así cada segundo se repinta solo esto y no la pantalla entera. */
function Elapsed({ since }: { since: string }) {
  const now = useNow(1000);
  return <b>{clock((now - Date.parse(since)) / 1000)}</b>;
}

export function WorkoutScreen() {
  // Se carga una vez y se edita en memoria; cada cambio se guarda al momento en la base de datos.
  const [workout, setWorkout] = useState<Workout | null | undefined>(undefined);
  const current = useRef<Workout | null>(null);
  // Ejercicio en el que se está: la siguiente serie se busca a partir de él.
  const [at, setAt] = useState(0);
  // Comentario del entrenador sobre la última serie marcada.
  const [line, setLine] = useState<Line | undefined>(undefined);
  const exercises = useExerciseMap();
  const history = useDoneWorkouts();
  const settings = useSettings();
  useWakeLock(settings.keepAwake && Boolean(workout));

  useEffect(() => {
    let alive = true;
    void db.workouts
      .where('status')
      .equals('active')
      .first()
      .then((w) => {
        if (!alive) return;
        current.current = w ?? null;
        setWorkout(w ?? null);
        // Al volver, se sigue por el último ejercicio con alguna serie hecha.
        if (w) setAt(Math.max(0, w.exercises.findLastIndex((e) => e.sets.some((s) => s.done))));
      });
    return () => {
      alive = false;
    };
  }, []);

  const next = useMemo(() => (workout ? nextPending(workout, at) : undefined), [workout, at]);

  if (workout === undefined || !exercises || !history) return <Page title="Entreno" back="/">{null}</Page>;
  if (workout === null) {
    return (
      <Page title="Entreno" back="/">
        <div className="empty">No hay ningún entreno en curso.</div>
        <button className="btn primary block" onClick={() => navigate('/', { replace: true })}>
          Ir a Inicio
        </button>
      </Page>
    );
  }

  const update = (w: Workout) => {
    current.current = w;
    setWorkout(w);
    void db.workouts.put(w);
  };
  // Con cada cambio se repasan las sugerencias: corregir un peso ya marcado corrige las siguientes.
  const setItems = (items: WorkoutExercise[], extra: Partial<Workout> = {}) =>
    update({ ...current.current!, ...extra, exercises: items.map((e) => ({ ...e, sets: carryWeights(e.sets) })) });
  const typeOf = (e: WorkoutExercise): ExerciseType => exercises.get(e.exerciseId)?.type ?? 'weight_reps';

  /** Marca o desmarca una serie. Devuelve false si no tiene datos suficientes. */
  const toggle = ({ exerciseIndex, setIndex }: SetRef): boolean => {
    const w = current.current!;
    const item = w.exercises[exerciseIndex];
    const put = (sets: WorkoutExercise['sets'], extra: Partial<Workout> = {}) =>
      setItems(w.exercises.map((x, i) => (i === exerciseIndex ? { ...x, sets } : x)), extra);
    setAt(exerciseIndex);
    setLine(undefined);
    if (item.sets[setIndex].done) {
      put(item.sets.map((s, j) => (j === setIndex ? { ...s, done: false } : s)));
      restTimer.stop();
      return true;
    }
    const sets = completeSet(item.sets, setIndex, typeOf(item));
    if (!sets) return false;
    put(sets, { lastSetAt: new Date().toISOString() });

    const name = exercises.get(item.exerciseId)?.name ?? '';
    const record = isAssisted(exercises.get(item.exerciseId)) ? undefined : liveRecord(exerciseSessions(history, item.exerciseId), typeOf(item), sets, setIndex);
    if (record) {
      const unit = RECORD_UNITS[record.kind];
      toast({
        text: `¡Récord! ${RECORD_LABELS[record.kind]}: ${fmt1(record.value)} ${unit}`,
        detail: `${name} · antes ${fmt1(record.previous)} ${unit}`,
        icon: 'trophy',
        accent: true,
        ms: 5000,
      });
    }
    const following = nextPending(current.current!, exerciseIndex);
    const coach = coachSettings(settings);
    if (!coach.hidden && !coach.muted) setLine(liveLine(isAssisted(exercises.get(item.exerciseId)) ? { ...item, sets, progression: null } : { ...item, sets }, setIndex, { record: Boolean(record), last: !following }));
    if (following && item.restSeconds > 0) {
      // Debe llamarse aquí, dentro del toque, para que iOS permita el sonido.
      restTimer.start(item.restSeconds, `Después: ${exercises.get(current.current!.exercises[following.exerciseIndex].exerciseId)?.name ?? name}`, settings.sound);
    } else if (!following) {
      restTimer.stop();
      // En modo guiado ya se ve la pantalla de «Todo hecho».
      if (!record && settings.workoutView === 'list') toast({ text: 'Todas las series hechas', detail: 'Termina el entreno cuando quieras.', icon: 'check', accent: true });
    }
    return true;
  };

  const discard = async () => {
    await db.workouts.delete(workout.id);
    restTimer.stop();
    navigate('/', { replace: true });
  };

  const finish = async () => {
    const w = current.current!;
    const doneN = doneSetCount(w);
    if (doneN === 0) {
      const ok = await confirmDialog({
        title: 'No has marcado ninguna serie',
        message: 'Sin series hechas no hay nada que guardar. ¿Descartar este entreno?',
        confirmLabel: 'Descartar entreno',
        cancelLabel: 'Seguir entrenando',
        danger: true,
      });
      if (ok) await discard();
      return;
    }
    const pending = w.exercises.reduce((n, e) => n + e.sets.length, 0) - doneN;
    const pendingText =
      pending > 0 ? `Quedan ${pending} ${pending === 1 ? 'serie sin marcar, que no se guardará' : 'series sin marcar, que no se guardarán'}.` : undefined;

    let end = new Date();
    const idle = w.lastSetAt ? end.getTime() - Date.parse(w.lastSetAt) : 0;
    if (w.lastSetAt && idle > FORGOTTEN_MS) {
      const choice = await actionSheet({
        title: `La última serie fue hace ${fmtDuration(idle / 1000)}. ¿A qué hora terminaste?`,
        actions: [
          { id: 'last', label: `A las ${fmtTime(w.lastSetAt)}, con la última serie`, icon: 'check' },
          { id: 'now', label: 'Ahora mismo', icon: 'timer' },
        ],
      });
      if (!choice) return;
      if (choice === 'last') end = new Date(w.lastSetAt);
    } else {
      const ok = await confirmDialog({
        title: '¿Terminar el entreno?',
        message: pendingText,
        confirmLabel: 'Terminar',
        cancelLabel: 'Seguir entrenando',
      });
      if (!ok) return;
    }

    const last = current.current!;
    const finished = finishWorkout(last, end);
    await db.workouts.put(finished);
    restTimer.stop();

    const routine = finished.routineId ? await db.routines.get(finished.routineId) : undefined;
    if (routine) {
      // Descanso y progresión cambiados durante el entreno pasan siempre a la rutina.
      const synced = syncSlots(routine, last);
      if (synced !== routine) await db.routines.put(synced);
      const merged = mergeIntoRoutine(synced, last);
      if (structureDiffers(synced, merged)) {
        const updateRoutine = await confirmDialog({
          title: '¿Guardar los cambios en la rutina?',
          message: `Hoy has cambiado ejercicios o series de «${routine.name}». Lo que solo te has saltado se conserva.`,
          confirmLabel: 'Guardar en la rutina',
          cancelLabel: 'Dejarla como estaba',
        });
        if (updateRoutine) await db.routines.put(merged);
      }
    }
    void takeSnapshot({ overwrite: true }).catch(() => {});
    navigate(`/summary/${finished.id}`, { replace: true });
  };

  const menu = async () => {
    const choice = await actionSheet({
      title: workout.name,
      actions: [
        { id: 'rename', label: 'Cambiar nombre', icon: 'edit' },
        { id: 'discard', label: 'Descartar entreno', icon: 'trash', danger: true },
      ],
    });
    if (choice === 'rename') {
      const name = await promptDialog({ title: 'Nombre del entreno', initial: workout.name });
      if (name) update({ ...current.current!, name });
    } else if (choice === 'discard') {
      const ok = await confirmDialog({
        title: '¿Descartar el entreno?',
        message: 'Se perderá todo lo que has registrado en él.',
        confirmLabel: 'Descartar',
        danger: true,
      });
      if (ok) await discard();
    }
  };

  const guided = settings.workoutView === 'guided';
  const total = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  const doneCount = doneSetCount(workout);

  return (
    <Page
      title={workout.name}
      back="/"
      onBack={() => goBack('/')}
      right={
        <>
          <button
            className="icon-btn"
            onClick={() => setSetting('workoutView', guided ? 'list' : 'guided')}
            aria-label={guided ? 'Ver la lista completa' : 'Ver ejercicio a ejercicio'}
          >
            <Icon name={guided ? 'list' : 'focus'} />
          </button>
          <button className="icon-btn" onClick={menu} aria-label="Opciones del entreno">
            <Icon name="more" />
          </button>
          <button className="btn primary sm" onClick={finish}>
            Terminar
          </button>
        </>
      }
      below={
        <div className="workout-progress" aria-label={`${doneCount} de ${total} series hechas`}>
          <Icon name="timer" size={16} />
          <Elapsed since={workout.startedAt} />
          <span className="bar" aria-hidden="true">
            <span style={{ width: `${total > 0 ? (doneCount / total) * 100 : 0}%` }} />
          </span>
          <span>
            {doneCount} de {total} series
          </span>
        </div>
      }
    >
      {guided ? (
        <GuidedWorkout
          workout={workout}
          exercises={exercises}
          next={next}
          onItems={(items) => setItems(items)}
          onToggle={toggle}
          onGoTo={(i) => {
            setAt(i);
            setLine(undefined);
          }}
          line={line}
          coachName={coachSettings(settings).name}
          onFinish={finish}
          onList={() => setSetting('workoutView', 'list')}
        />
      ) : (
        <>
          <ExerciseList
            items={workout.exercises}
            mode="active"
            exercises={exercises}
            history={history}
            defaultRest={settings.defaultRest}
            current={next}
            onChange={(items) => setItems(items)}
            onToggle={toggle}
          />
          <button className="btn primary block lg" onClick={finish}>
            Terminar entreno
          </button>
        </>
      )}
    </Page>
  );
}
