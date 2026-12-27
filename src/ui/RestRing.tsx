import { useEffect, useSyncExternalStore } from 'react';
import { clock } from '../lib/format';
import { useNow } from '../lib/hooks';
import { restTimer, type RestState } from '../lib/restTimer';

export interface Rest extends RestState {
  /** Segundos que quedan; 0 o menos si ya ha terminado. */
  remaining: number;
  finished: boolean;
}

/** El descanso en marcha. Al terminar, avisa, se queda unos segundos a la vista y se retira solo. */
export function useRest(): Rest | null {
  const rest = useSyncExternalStore(restTimer.subscribe, restTimer.get);
  const now = useNow(250, rest !== null);
  const remaining = rest ? (rest.endsAt - now) / 1000 : 0;
  const finished = rest !== null && remaining <= 0;
  useEffect(() => {
    if (!finished) return;
    if ('vibrate' in navigator) navigator.vibrate?.([200, 100, 200]);
    const id = window.setTimeout(() => restTimer.stop(), 6000);
    return () => window.clearTimeout(id);
  }, [finished]);
  return rest ? { ...rest, remaining, finished } : null;
}

const LENGTH = 2 * Math.PI * 21;

export function RestRing({ rest, large = false }: { rest: Rest; large?: boolean }) {
  const done = rest.finished ? 1 : Math.min(1, Math.max(0, 1 - rest.remaining / rest.total));
  return (
    <div className={`ring${large ? ' large' : ''}`}>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle className="ring-track" cx="24" cy="24" r="21" />
        <circle className="ring-value" cx="24" cy="24" r="21" strokeDasharray={LENGTH} strokeDashoffset={LENGTH * done} />
      </svg>
      <span className="time">{rest.finished ? '¡Ya!' : clock(Math.ceil(rest.remaining))}</span>
    </div>
  );
}
