import { useEffect, useRef, useState } from 'react';
import { db } from '../db/db';
import { uid, type Routine, type RoutineExercise, type WorkoutExercise } from '../db/schema';
import { pickValues } from '../domain/workout';
import { useDoneWorkouts, useExerciseMap, useSettings } from '../lib/hooks';
import { clearDraft, readDraft, writeDraft } from '../lib/drafts';
import { goBack } from '../lib/router';
import { confirmDialog } from '../ui/dialogs';
import { ExerciseList } from '../ui/ExerciseList';
import { Page } from '../ui/layout';
import { toast } from '../ui/toast';
import { startWorkout } from './actions';

const toEditable = (e: RoutineExercise): WorkoutExercise => ({ ...e, sets: e.sets.map((s) => ({ ...s, done: false })) });

const toRoutine = (e: WorkoutExercise): RoutineExercise => {
  const out: RoutineExercise = {
    exerciseId: e.exerciseId,
    restSeconds: e.restSeconds,
    sets: e.sets.map((s) => ({ type: s.type, ...pickValues(s) })),
  };
  if (e.notes) out.notes = e.notes;
  if (e.supersetId !== undefined) out.supersetId = e.supersetId;
  if (e.progression !== undefined) out.progression = e.progression;
  return out;
};

interface RoutineDraft {
  /** `updatedAt` de la rutina al empezar a editar; vacío si es nueva. */
  base: string;
  name: string;
  items: WorkoutExercise[];
}

export function RoutineEditor({ id }: { id: string }) {
  const isNew = id === 'new';
  const [original, setOriginal] = useState<Routine | null | undefined>(isNew ? null : undefined);
  const [name, setName] = useState('');
  const [items, setItems] = useState<WorkoutExercise[]>([]);
  const [dirty, setDirty] = useState(false);
  const exercises = useExerciseMap();
  const history = useDoneWorkouts();
  const settings = useSettings();

  const draftKey = `routine.${id}`;
  // Lo último, sin esperar a repintar: «Deshacer» puede llegar desde una versión anterior de la pantalla.
  const latest = useRef({ name, items });
  const show = (n: string, list: WorkoutExercise[]) => {
    latest.current = { name: n, items: list };
    setName(n);
    setItems(list);
  };
  const restoreDraft = (base: string) => {
    const draft = readDraft<RoutineDraft>(draftKey);
    if (!draft) return;
    // Si la rutina ha cambiado desde entonces (por ejemplo, al terminar un entreno), el borrador ya no vale.
    if (draft.base !== base) {
      clearDraft(draftKey);
      toast({ text: 'La rutina ha cambiado', detail: 'Lo que dejaste sin guardar era de una versión anterior y se ha descartado.', icon: 'edit' });
      return;
    }
    show(draft.name, draft.items);
    setDirty(true);
    toast({ text: 'Cambios sin guardar recuperados', detail: 'Guárdalos o sal sin guardar.', icon: 'edit' });
  };
  const edit = (next: { name?: string; items?: WorkoutExercise[] }) => {
    const value = { ...latest.current, ...next };
    show(value.name, value.items);
    setDirty(true);
    writeDraft(draftKey, { base: original?.updatedAt ?? '', ...value } satisfies RoutineDraft);
  };

  useEffect(() => {
    if (isNew) return restoreDraft('');
    let alive = true;
    void db.routines.get(id).then((r) => {
      if (!alive) return;
      setOriginal(r ?? null);
      if (r) {
        show(r.name, r.exercises.map(toEditable));
        restoreDraft(r.updatedAt);
      }
    });
    return () => {
      alive = false;
    };
  }, [id, isNew]);

  if (original === undefined || !exercises || !history) return <Page title="Rutina" back="/">{null}</Page>;
  if (!isNew && original === null) {
    return (
      <Page title="Rutina" back="/">
        <div className="empty">Esta rutina ya no existe.</div>
      </Page>
    );
  }

  const build = async (): Promise<Routine> => ({
    id: original?.id ?? uid(),
    name: name.trim(),
    order: original?.order ?? (await db.routines.count()),
    exercises: items.map(toRoutine),
    updatedAt: new Date().toISOString(),
  });

  const save = async () => {
    await db.routines.put(await build());
    clearDraft(draftKey);
    goBack('/');
  };

  const back = async () => {
    if (
      !dirty ||
      (await confirmDialog({
        title: '¿Salir sin guardar?',
        message: 'Se perderán los cambios de esta rutina.',
        confirmLabel: 'Salir sin guardar',
        cancelLabel: 'Seguir editando',
        danger: true,
      }))
    ) {
      clearDraft(draftKey);
      goBack('/');
    }
  };

  const canSave = name.trim() !== '' && items.length > 0;

  return (
    <Page
      title={isNew ? 'Nueva rutina' : 'Editar rutina'}
      back="/"
      onBack={back}
      right={
        <button className="btn primary sm" onClick={save} disabled={!canSave}>
          Guardar
        </button>
      }
    >
      <input
        className="input title-input"
        value={name}
        placeholder="Nombre de la rutina"
        aria-label="Nombre de la rutina"
        onChange={(e) => edit({ name: e.target.value })}
      />
      <ExerciseList
        items={items}
        mode="plan"
        exercises={exercises}
        history={history}
        defaultRest={settings.defaultRest}
        onChange={(next) => edit({ items: next })}
      />
      {!isNew && (
        <button
          className="btn block"
          disabled={!canSave}
          onClick={async () => {
            const routine = await build();
            await db.routines.put(routine);
            clearDraft(draftKey);
            setOriginal(routine);
            setDirty(false);
            await startWorkout(routine);
          }}
        >
          {dirty ? 'Guardar y empezar entreno' : 'Empezar entreno'}
        </button>
      )}
      {!canSave && <p className="small muted">Para guardar, pon un nombre y añade al menos un ejercicio.</p>}
    </Page>
  );
}
