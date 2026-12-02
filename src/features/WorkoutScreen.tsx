import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { db } from '../db/db';
import type { Workout, WorkoutExercise } from '../db/schema';
import {
  doneSetCount,
  finishWorkout,
  routineFromWorkout,
  structureDiffers,
  syncProgression,
} from '../domain/workout';
import { clock } from '../lib/format';
import { useDoneWorkouts, useExerciseMap, useNow, useSettings, useWakeLock } from '../lib/hooks';
import { lockScreen, lockScreenSupported } from '../lib/lockScreen';
import { restTimer } from '../lib/restTimer';
import { goBack, navigate } from '../lib/router';
import { actionSheet, confirmDialog, promptDialog } from '../ui/dialogs';
import { ExerciseList } from '../ui/ExerciseList';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { syncLockScreen, WORKOUT_CHANGED } from './lockControls';

export function WorkoutScreen() {
  // Se carga una vez y se edita en memoria; cada cambio se guarda al momento en la base de datos.
  const [workout, setWorkout] = useState<Workout | null | undefined>(undefined);
  const current = useRef<Workout | null>(null);
  const exercises = useExerciseMap();
  const history = useDoneWorkouts();
  const settings = useSettings();
  const now = useNow(1000);
  useWakeLock(settings.keepAwake && Boolean(workout));

  const lockActive = useSyncExternalStore(lockScreen.subscribe, lockScreen.isActive);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void db.workouts
        .where('status')
        .equals('active')
        .first()
        .then((w) => {
          if (!alive) return;
          current.current = w ?? null;
          setWorkout(w ?? null);
        });
    load();
    // Una serie marcada desde la pantalla de bloqueo cambia el entreno sin pasar por aquí.
    window.addEventListener(WORKOUT_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(WORKOUT_CHANGED, load);
    };
  }, []);

  // Controles de la pantalla de bloqueo: el audio solo puede arrancar con un toque del usuario,
  // así que se activa con el primero que haga dentro del entreno.
  const wantsLock = settings.lockScreen && lockScreenSupported() && Boolean(workout);
  useEffect(() => {
    if (!wantsLock) return;
    const onTouch = () => {
      if (lockScreen.isActive()) return;
      void lockScreen.activate().then((ok) => {
        if (ok) void syncLockScreen();
      });
    };
    document.addEventListener('click', onTouch, true);
    return () => document.removeEventListener('click', onTouch, true);
  }, [wantsLock]);
  useEffect(() => {
    if (!settings.lockScreen) lockScreen.deactivate();
  }, [settings.lockScreen]);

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

  const update = (next: Workout) => {
    current.current = next;
    setWorkout(next);
    void db.workouts.put(next).then(() => syncLockScreen());
  };

  const total = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  const doneCount = doneSetCount(workout);

  const discard = async () => {
    await db.workouts.delete(workout.id);
    restTimer.stop();
    lockScreen.deactivate();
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
    const ok = await confirmDialog({
      title: '¿Terminar el entreno?',
      message:
        pending > 0
          ? `Quedan ${pending} ${pending === 1 ? 'serie sin marcar, que no se guardará' : 'series sin marcar, que no se guardarán'}.`
          : undefined,
      confirmLabel: 'Terminar',
      cancelLabel: 'Seguir entrenando',
    });
    if (!ok) return;

    const finished = finishWorkout(current.current!);
    await db.workouts.put(finished);
    restTimer.stop();
    lockScreen.deactivate();

    let routine = finished.routineId ? await db.routines.get(finished.routineId) : undefined;
    if (routine) {
      // Los ajustes de progresión cambiados durante el entreno se guardan siempre en la rutina.
      const synced = syncProgression(routine, finished);
      if (synced !== routine) await db.routines.put(synced);
      routine = synced;
    }
    if (routine && structureDiffers(routine, finished)) {
      const updateRoutine = await confirmDialog({
        title: '¿Actualizar la rutina?',
        message: `Hoy no has hecho exactamente lo que marca «${routine.name}». Si la actualizas, la rutina quedará con los ejercicios y series que has hecho hoy.`,
        confirmLabel: 'Actualizar rutina',
        cancelLabel: 'Dejarla como estaba',
      });
      if (updateRoutine) await db.routines.put(routineFromWorkout(routine, finished));
    }
    navigate(`/history/${finished.id}`, { replace: true });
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

  const onSetDone = (exerciseIndex: number) => {
    const ex = current.current!.exercises[exerciseIndex];
    if (!ex || ex.restSeconds <= 0) return;
    restTimer.start(ex.restSeconds, exercises.get(ex.exerciseId)?.name ?? '', settings.sound);
  };

  return (
    <Page
      title={workout.name}
      back="/"
      onBack={() => goBack('/')}
      right={
        <>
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
          <b>{clock((now - Date.parse(workout.startedAt)) / 1000)}</b>
          <span className="bar" aria-hidden="true">
            <span style={{ width: `${total > 0 ? (doneCount / total) * 100 : 0}%` }} />
          </span>
          <span>
            {doneCount} de {total} series
          </span>
        </div>
      }
    >
      {wantsLock && (
        <p className={`chip ${lockActive ? 'accent' : 'warn'}`} style={{ alignSelf: 'flex-start' }} role="status">
          {lockActive ? 'Controles de bloqueo activos' : 'Toca la pantalla para activar los controles de bloqueo'}
        </p>
      )}
      <ExerciseList
        items={workout.exercises}
        mode="active"
        exercises={exercises}
        history={history}
        defaultRest={settings.defaultRest}
        onChange={(items: WorkoutExercise[]) => update({ ...current.current!, exercises: items })}
        onSetDone={onSetDone}
      />
      <button className="btn primary block lg" onClick={finish}>
        Terminar entreno
      </button>
    </Page>
  );
}
