/**
 * Borradores de lo que se está editando (una rutina, un entreno pasado). Si se sale sin
 * guardar, se cierra la app o iOS la descarga de memoria, al volver no se ha perdido nada.
 */
const PREFIX = 'mfh.draft.';

export function readDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* sin espacio o almacenamiento no disponible: se sigue editando sin borrador */
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* nada que hacer */
  }
}

/** Al reemplazar o borrar todos los datos, los borradores ya no corresponden a nada. */
export function clearAllDrafts(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
  } catch {
    /* nada que hacer */
  }
}
