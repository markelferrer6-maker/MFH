import { isEquipment, type Equipment } from '../data/equipment';

/** Un sitio donde se entrena, con lo que hay en él. */
export interface Place {
  id: string;
  name: string;
  equipment: Equipment[];
}

export interface Places {
  list: Place[];
  /** Dónde se está entrenando ahora. null: sin límite de equipo. */
  current: string | null;
}

/** Los sitios guardados, limpios: pueden venir de una copia antigua o tocada a mano. */
export function normalizePlaces(raw: unknown): Places {
  const data = (typeof raw === 'object' && raw !== null ? raw : {}) as { list?: unknown; current?: unknown };
  const list: Place[] = [];
  for (const p of Array.isArray(data.list) ? (data.list as (Partial<Place> | null)[]) : []) {
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || list.some((x) => x.id === p.id)) continue;
    list.push({ id: p.id, name: p.name, equipment: Array.isArray(p.equipment) ? [...new Set(p.equipment.filter(isEquipment))] : [] });
  }
  return { list, current: list.some((p) => p.id === data.current) ? (data.current as string) : null };
}

export const currentPlace = (places: Places): Place | undefined => places.list.find((p) => p.id === places.current);
