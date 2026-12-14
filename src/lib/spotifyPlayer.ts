import { spotify, SpotifyError, type Playback, type Spotify } from './spotify';

/**
 * Estado compartido de lo que suena en Spotify, para la barra del entreno y Ajustes.
 * Mientras alguien lo observa, consulta a Spotify cada pocos segundos; tras cada orden
 * actualiza al momento y vuelve a consultar, porque Spotify tarda un poco en reflejarla.
 */
export interface PlayerState {
  /** `undefined`: aún sin consultar. `null`: Spotify no tiene ningún dispositivo activo. */
  playback: Playback | null | undefined;
  /** Mensaje de la última orden rechazada; se retira solo. */
  error: string | null;
  busy: boolean;
}

export interface PlayerEnv {
  client: Pick<Spotify, 'subscribe' | 'status' | 'playback' | 'pause' | 'resume' | 'next' | 'previous'>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

export const POLL_MS = 5000;
/** Spotify tarda en reflejar una orden: se vuelve a consultar al poco. */
const SETTLE_MS = 800;
const ERROR_MS = 6000;
/** Espera mínima si Spotify dice que se le llama demasiado. */
const BACKOFF_MS = 30_000;

const EMPTY: PlayerState = { playback: undefined, error: null, busy: false };

export function createPlayer(env: PlayerEnv) {
  const listeners = new Set<() => void>();
  let state = EMPTY;
  let watchers = 0;
  let pollTimer: unknown;
  let errorTimer: unknown;
  /** Cambia con cada orden: una consulta anterior a la orden ya no vale. */
  let epoch = 0;
  let connected = env.client.status().connected;

  const set = (patch: Partial<PlayerState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  const schedule = (ms: number) => {
    env.clearTimeout(pollTimer);
    pollTimer = watchers > 0 ? env.setTimeout(() => void poll(), ms) : undefined;
  };

  const showError = (e: unknown) => {
    env.clearTimeout(errorTimer);
    set({ error: e instanceof Error ? e.message : String(e) });
    errorTimer = env.setTimeout(() => set({ error: null }), ERROR_MS);
  };

  async function poll(): Promise<void> {
    if (!env.client.status().connected) return;
    const mine = epoch;
    let wait = POLL_MS;
    try {
      const playback = await env.client.playback();
      if (mine === epoch) set({ playback });
    } catch (e) {
      // Un fallo al consultar (sin red, por ejemplo) no se enseña: se conserva lo último sabido.
      if (e instanceof SpotifyError && e.status === 429) wait = Math.max(BACKOFF_MS, (e.retryAfter ?? 0) * 1000);
    }
    schedule(wait);
  }

  const order = async (send: () => Promise<void>, optimistic?: (p: Playback) => Playback) => {
    if (state.busy) return;
    epoch++;
    env.clearTimeout(errorTimer);
    set({ busy: true, error: null });
    try {
      await send();
      if (optimistic && state.playback) set({ playback: optimistic(state.playback) });
    } catch (e) {
      // Si la sesión ha caducado, ya lo dice el estado del cliente.
      if (env.client.status().connected) showError(e);
    }
    set({ busy: false });
    schedule(SETTLE_MS);
  };

  env.client.subscribe(() => {
    const now = env.client.status().connected;
    if (now === connected) return;
    connected = now;
    // Conexión nueva o sesión cerrada: se empieza de cero.
    env.clearTimeout(errorTimer);
    set(EMPTY);
    if (now && watchers > 0) void poll();
  });

  return {
    get: (): PlayerState => state,
    subscribe(cb: () => void): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    /** Empieza a consultar mientras haya alguien mirando. Devuelve cómo dejar de mirar. */
    watch(): () => void {
      if (++watchers === 1) void poll();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        if (--watchers === 0) env.clearTimeout(pollTimer);
      };
    },
    toggle: () => {
      const playing = state.playback?.isPlaying === true;
      return order(playing ? env.client.pause : env.client.resume, (p) => ({ ...p, isPlaying: !playing }));
    },
    next: () => order(env.client.next),
    previous: () => order(env.client.previous),
  };
}

export type Player = ReturnType<typeof createPlayer>;

export const player = createPlayer({
  client: spotify,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});
