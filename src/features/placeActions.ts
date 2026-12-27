import { useMemo } from 'react';
import { db, setSetting } from '../db/db';
import { uid } from '../db/schema';
import { currentPlace, normalizePlaces, type Place, type Places } from '../domain/places';
import { useSettings } from '../lib/hooks';
import { actionSheet, promptDialog } from '../ui/dialogs';
import { toast } from '../ui/toast';

const MAX_NAME = 24;

export function usePlaces(): Places & { place: Place | undefined } {
  const raw = useSettings().places;
  return useMemo(() => {
    const places = normalizePlaces(raw);
    return { ...places, place: currentPlace(places) };
  }, [raw]);
}

/** Cambia los sitios a partir de lo guardado en ese momento: dos toques seguidos no se pisan. */
export const patchPlaces = (change: (p: Places) => Places): Promise<void> =>
  db.transaction('rw', db.settings, async () => {
    await setSetting('places', change(normalizePlaces((await db.settings.get('places'))?.value)));
  });

export const setCurrentPlace = (current: string | null): Promise<void> => patchPlaces((p) => ({ ...p, current }));

export const patchPlace = (id: string, change: (p: Place) => Place): Promise<void> =>
  patchPlaces((all) => ({ ...all, list: all.list.map((p) => (p.id === id ? change(p) : p)) }));

/** Pregunta el nombre y crea el sitio, que pasa a ser el actual. Devuelve su id. */
export async function createPlace(): Promise<string | undefined> {
  const name = (await promptDialog({ title: 'Nombre del sitio', placeholder: 'Gimnasio del pueblo', confirmLabel: 'Crear' }))?.trim().slice(0, MAX_NAME);
  if (!name) return undefined;
  const id = uid();
  await patchPlaces((p) => ({ list: [...p.list, { id, name, equipment: [] }], current: id }));
  return id;
}

export async function renamePlace(place: Place): Promise<void> {
  const name = (await promptDialog({ title: 'Nombre del sitio', initial: place.name }))?.trim().slice(0, MAX_NAME);
  if (name) await patchPlace(place.id, (p) => ({ ...p, name }));
}

export async function removePlace(place: Place): Promise<void> {
  let index = 0;
  let wasCurrent = false;
  await patchPlaces((p) => {
    index = p.list.findIndex((x) => x.id === place.id);
    wasCurrent = p.current === place.id;
    return { list: p.list.filter((x) => x.id !== place.id), current: p.current === place.id ? null : p.current };
  });
  // Solo se repone lo borrado: lo que se haya cambiado después se queda.
  const undo = () =>
    patchPlaces((p) => ({ list: p.list.toSpliced(index, 0, place), current: wasCurrent && p.current === null ? place.id : p.current }));
  toast({ text: `${place.name} borrado`, detail: 'Tus rutinas y entrenos siguen igual.', icon: 'trash', action: { label: 'Deshacer', run: () => void undo() } });
}

/** Elegir sitio desde una hoja. Devuelve false si se cierra sin elegir. */
export async function pickPlace(places: Places): Promise<boolean> {
  const ALL = 'all';
  const id = await actionSheet({
    title: '¿Dónde estás?',
    actions: [
      ...places.list.map((p) => ({ id: p.id, label: p.name, icon: 'pin' as const, selected: p.id === places.current })),
      { id: ALL, label: 'Gimnasio completo', icon: 'dumbbell' as const, selected: places.current === null },
    ],
  });
  if (id === undefined) return false;
  await setCurrentPlace(id === ALL ? null : id);
  return true;
}
