import { useMemo } from 'react';
import { catalogCount, EQUIPMENT, EQUIPMENT_GROUPS, usedEquipment, type Equipment } from '../data/equipment';
import type { Place } from '../domain/places';
import { useDoneWorkouts, useExerciseMap } from '../lib/hooks';
import { goBack, navigate } from '../lib/router';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { createPlace, patchPlace, removePlace, renamePlace, setCurrentPlace, usePlaces } from './placeActions';

export const equipmentLabel = (p: Place): string =>
  p.equipment.length === 0 ? 'Sin equipo: solo ejercicios sin material' : p.equipment.map((x) => EQUIPMENT[x]).join(', ');

/** Los sitios donde se entrena. Tocar uno lo elige; el lápiz abre su equipo. */
export function PlacesScreen() {
  const { list, current } = usePlaces();
  const add = async () => {
    const id = await createPlace();
    if (id) navigate(`/places/${id}`);
  };
  const row = (id: string | null, name: string, detail: string) => (
    <button className="grow place-pick" aria-pressed={current === id} onClick={() => void setCurrentPlace(id)}>
      <span className={`place-dot${current === id ? ' on' : ''}`}>{current === id && <Icon name="check" size={16} />}</span>
      <span className="grow">
        <span className="title">{name}</span>
        <span className="small muted clamp">{detail}</span>
      </span>
    </button>
  );
  return (
    <Page title="Mis sitios" back="/settings" onBack={() => goBack('/settings')}>
      <p className="muted">Elige dónde estás y solo te propondré ejercicios que puedas hacer ahí.</p>
      <div className="list">
        {list.map((p) => (
          <div className="list-item" key={p.id}>
            {row(p.id, p.name, equipmentLabel(p))}
            <button className="icon-btn" onClick={() => navigate(`/places/${p.id}`)} aria-label={`Editar ${p.name}`}>
              <Icon name="edit" size={20} />
            </button>
          </div>
        ))}
        <div className="list-item">{row(null, 'Gimnasio completo', 'Sin límite de equipo')}</div>
      </div>
      <button className="btn block" onClick={add}>
        <Icon name="plus" size={18} /> Nuevo sitio
      </button>
    </Page>
  );
}

/** Qué hay en un sitio. Se guarda con cada toque. */
export function PlaceEditor({ id }: { id: string }) {
  const { list, current } = usePlaces();
  const history = useDoneWorkouts();
  const exercises = useExerciseMap();
  const used = useMemo(() => usedEquipment(history ?? [], exercises ?? new Map()), [history, exercises]);
  const place = list.find((p) => p.id === id);
  if (!history || !exercises) return <Page title="Sitio" back="/places">{null}</Page>;
  if (!place) {
    return (
      <Page title="Sitio" back="/places">
        <div className="empty">Este sitio ya no existe.</div>
      </Page>
    );
  }

  const has = new Set(place.equipment);
  const toggle = (x: Equipment) =>
    patchPlace(id, (p) => ({ ...p, equipment: p.equipment.includes(x) ? p.equipment.filter((y) => y !== x) : [...p.equipment, x] }));
  const chips = (title: string, keys: Equipment[], extra?: (x: Equipment) => string) => (
    <div className="chips" role="group" aria-label={title}>
      {keys.map((x) => (
        <button key={x} className={`chip pick${has.has(x) ? ' on' : ''}`} aria-pressed={has.has(x)} onClick={() => void toggle(x)}>
          {EQUIPMENT[x]}
          {extra && <span className="chip-note">{extra(x)}</span>}
        </button>
      ))}
    </div>
  );
  const usedKeys = [...used.keys()];
  const allUsed = usedKeys.every((x) => has.has(x));

  return (
    <Page
      title={place.name}
      back="/places"
      onBack={() => goBack('/places')}
      right={
        <button className="icon-btn" onClick={() => void renamePlace(place)} aria-label="Cambiar nombre">
          <Icon name="edit" />
        </button>
      }
    >
      <p className="muted" aria-live="polite">
        Marca lo que hay. Ahora mismo puedes hacer <b className="place-count">{catalogCount(has)}</b> ejercicios de la app.
      </p>
      <div className="card">
        <label className="switch-row">
          <span className="grow">Estoy aquí ahora</span>
          <input className="switch" type="checkbox" checked={current === id} onChange={(e) => void setCurrentPlace(e.target.checked ? id : null)} />
        </label>
      </div>
      {usedKeys.length > 0 && (
        <div className="card stack">
          <div>
            <h2>Lo que ya has usado</h2>
            <p className="small muted">Según tu historial. El número son los entrenos en que lo usaste.</p>
          </div>
          {chips('Lo que ya has usado', usedKeys, (x) => String(used.get(x)))}
          {!allUsed && (
            <button className="btn soft block" onClick={() => void patchPlace(id, (p) => ({ ...p, equipment: [...new Set([...p.equipment, ...usedKeys])] }))}>
              <Icon name="check" size={18} /> Marcar todo lo que he usado
            </button>
          )}
        </div>
      )}
      {EQUIPMENT_GROUPS.map((g) => {
        const rest = (Object.keys(g.items) as Equipment[]).filter((x) => !used.has(x));
        if (rest.length === 0) return null;
        return (
          <div className="card stack" key={g.title}>
            <h2>{g.title}</h2>
            {chips(g.title, rest)}
          </div>
        );
      })}
      {has.has('barbell') && !has.has('rack') && (
        <p className="small muted">Sin soportes no te propongo press de banca ni sentadilla con barra: no es seguro. Si los hay, márcalos.</p>
      )}
      <button className="btn primary block" onClick={() => goBack('/places')}>
        Listo
      </button>
      <button
        className="btn danger block"
        onClick={async () => {
          await removePlace(place);
          goBack('/places');
        }}
      >
        Borrar sitio
      </button>
    </Page>
  );
}
