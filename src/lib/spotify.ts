/**
 * Control de Spotify desde la app.
 *
 * La app no reproduce nada: envía órdenes por internet a la API web de Spotify, y la música
 * sigue sonando en la app de Spotify. El inicio de sesión es "Authorization Code con PKCE":
 * no necesita servidor ni clave secreta.
 *
 * El identificador de cliente y los accesos se guardan solo en localStorage, fuera de la
 * base de datos, para que no viajen en las copias de seguridad.
 */

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_URL = 'https://api.spotify.com/v1';
const SCOPES = 'user-read-playback-state user-modify-playback-state';
const STORAGE_KEY = 'mfh.spotify';
/** Margen para renovar el acceso antes de que caduque. */
const EXPIRY_MARGIN_MS = 60_000;

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SpotifyEnv {
  storage: KV;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
}

interface Pending {
  state: string;
  verifier: string;
  redirectUri: string;
}

interface Token {
  access: string;
  refresh?: string;
  expiresAt: number;
}

interface Stored {
  clientId?: string;
  pending?: Pending;
  token?: Token;
  /** La sesión se perdió sin que nadie la cerrara: caducó o Spotify retiró el permiso. */
  expired?: boolean;
}

export interface Playback {
  isPlaying: boolean;
  track?: string;
  artists?: string;
  device?: string;
  /** Dirección de la carátula más pequeña que ofrece Spotify. */
  art?: string;
}

export interface SpotifyStatus {
  clientId: string;
  connected: boolean;
  /** Se ha pedido el inicio de sesión y falta el código de vuelta. */
  awaitingCode: boolean;
  /** Había conexión y se ha perdido sola: hay que volver a conectar. */
  expired: boolean;
}

/** Error devuelto por Spotify, con su mensaje tal cual para poder diagnosticarlo. */
export class SpotifyError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
    /** Segundos que Spotify pide esperar antes de volver a llamar (respuesta 429). */
    readonly retryAfter?: number,
  ) {
    super(`Spotify respondió ${status}: ${detail}`);
    this.name = 'SpotifyError';
  }
}

/* ---------- PKCE ---------- */

const UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

export function randomString(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  // 256 no es múltiplo de 66: el sesgo es mínimo y no importa para un valor de 64 caracteres.
  for (const b of bytes) out += UNRESERVED[b % UNRESERVED.length];
  return out;
}

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Reto S256 de PKCE: SHA-256 del verificador, en base64 para URL (RFC 7636). */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/* ---------- Dirección de retorno ---------- */

/** Dirección exacta de la app, que hay que registrar en Spotify como "Redirect URI". */
export function redirectUriFor(loc: { origin: string; pathname: string }): string {
  return loc.origin + loc.pathname.replace(/index\.html$/, '');
}

export interface Callback {
  code?: string;
  state?: string;
  error?: string;
}

/** Lee la vuelta de Spotify (`?code=...&state=...` o `?error=...&state=...`). */
export function parseCallback(search: string): Callback | null {
  const params = new URLSearchParams(search);
  const state = params.get('state') ?? undefined;
  const code = params.get('code') ?? undefined;
  const error = params.get('error') ?? undefined;
  if (!state || (!code && !error)) return null;
  return { code, state, error };
}

/* ---------- Cliente ---------- */

async function errorFrom(res: Response): Promise<SpotifyError> {
  const text = await res.text().catch(() => '');
  let detail = text.trim();
  try {
    const body = JSON.parse(text) as { error?: unknown; error_description?: unknown };
    if (body.error && typeof body.error === 'object') {
      const e = body.error as { message?: unknown; reason?: unknown };
      detail = [e.message, e.reason].filter((x) => typeof x === 'string' && x).join(' · ') || detail;
    } else if (typeof body.error === 'string') {
      detail = [body.error, body.error_description].filter((x) => typeof x === 'string' && x).join(' · ');
    }
  } catch {
    // No era JSON: se muestra el texto tal cual.
  }
  const wait = Number(res.headers.get('Retry-After'));
  return new SpotifyError(res.status, detail || 'sin más detalle', Number.isFinite(wait) && wait > 0 ? wait : undefined);
}

export function createSpotify(env: SpotifyEnv) {
  const listeners = new Set<() => void>();
  let snapshot: SpotifyStatus | null = null;

  const read = (): Stored => {
    try {
      const raw = env.storage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? (parsed as Stored) : {};
    } catch {
      return {};
    }
  };
  const write = (next: Stored) => {
    try {
      if (next.clientId || next.pending || next.token) env.storage.setItem(STORAGE_KEY, JSON.stringify(next));
      else env.storage.removeItem(STORAGE_KEY);
    } catch {
      // Sin almacenamiento disponible (modo privado): la conexión no se conserva.
    }
    snapshot = null;
    listeners.forEach((l) => l());
  };

  const saveToken = (stored: Stored, body: unknown, previousRefresh?: string): Token => {
    const b = body as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
    if (typeof b.access_token !== 'string') throw new SpotifyError(200, 'la respuesta no trae access_token');
    const token: Token = {
      access: b.access_token,
      refresh: typeof b.refresh_token === 'string' ? b.refresh_token : previousRefresh,
      expiresAt: env.now() + (typeof b.expires_in === 'number' ? b.expires_in : 3600) * 1000,
    };
    write({ clientId: stored.clientId, token });
    return token;
  };

  const tokenRequest = async (params: Record<string, string>): Promise<unknown> => {
    const res = await env.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    if (!res.ok) throw await errorFrom(res);
    return res.json();
  };

  const refresh = async (): Promise<Token> => {
    const stored = read();
    if (!stored.clientId || !stored.token?.refresh) {
      write({ clientId: stored.clientId, expired: true });
      throw new SpotifyError(401, 'la sesión ha caducado; vuelve a conectar');
    }
    try {
      const body = await tokenRequest({ grant_type: 'refresh_token', refresh_token: stored.token.refresh, client_id: stored.clientId });
      return saveToken(stored, body, stored.token.refresh);
    } catch (e) {
      // Spotify rechaza la renovación (permiso retirado o caducado): hay que volver a conectar.
      if (e instanceof SpotifyError && e.status >= 400 && e.status < 500) write({ clientId: stored.clientId, expired: true });
      throw e;
    }
  };

  const accessToken = async (): Promise<string> => {
    const { token } = read();
    if (!token) throw new SpotifyError(401, 'no hay conexión con Spotify');
    return (token.expiresAt - env.now() > EXPIRY_MARGIN_MS ? token : await refresh()).access;
  };

  const call = async (method: string, path: string): Promise<Response> => {
    const send = async (access: string) => env.fetch(API_URL + path, { method, headers: { Authorization: `Bearer ${access}` } });
    let res = await send(await accessToken());
    if (res.status === 401) res = await send((await refresh()).access);
    if (!res.ok) throw await errorFrom(res);
    return res;
  };

  return {
    subscribe(cb: () => void): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },

    status(): SpotifyStatus {
      if (!snapshot) {
        const s = read();
        snapshot = {
          clientId: s.clientId ?? '',
          connected: Boolean(s.token),
          awaitingCode: Boolean(s.pending),
          expired: !s.token && s.expired === true,
        };
      }
      return snapshot;
    },

    setClientId(clientId: string): void {
      const stored = read();
      const next = clientId.trim();
      // Otro identificador invalida la sesión y el inicio de sesión a medias.
      write(next === stored.clientId ? stored : { clientId: next || undefined });
    },

    /** Prepara el inicio de sesión y devuelve la página de Spotify a la que hay que ir. */
    async beginLogin(redirectUri: string): Promise<string> {
      const stored = read();
      if (!stored.clientId) throw new Error('Falta el Client ID.');
      const pending: Pending = { state: randomString(16), verifier: randomString(64), redirectUri };
      write({ ...stored, pending });
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: stored.clientId,
        scope: SCOPES,
        redirect_uri: redirectUri,
        state: pending.state,
        code_challenge_method: 'S256',
        code_challenge: await challengeFor(pending.verifier),
      });
      return `${AUTHORIZE_URL}?${params.toString()}`;
    },

    /** ¿Este código de vuelta responde al inicio de sesión pedido desde aquí? */
    ownsCallback(state: string | undefined): boolean {
      const { pending } = read();
      return Boolean(pending && state && pending.state === state);
    },

    /** Cambia el código de vuelta por los accesos. */
    async completeLogin(code: string): Promise<void> {
      const stored = read();
      if (!stored.clientId || !stored.pending) throw new Error('No hay ningún inicio de sesión a medias. Pulsa Conectar otra vez.');
      const body = await tokenRequest({
        grant_type: 'authorization_code',
        code: code.trim(),
        redirect_uri: stored.pending.redirectUri,
        client_id: stored.clientId,
        code_verifier: stored.pending.verifier,
      });
      saveToken(stored, body);
    },

    cancelLogin(): void {
      const stored = read();
      write({ clientId: stored.clientId, token: stored.token });
    },

    /** Qué suena ahora. `null` si Spotify no tiene ningún dispositivo activo. */
    async playback(): Promise<Playback | null> {
      const res = await call('GET', '/me/player');
      if (res.status === 204) return null;
      const body = (await res.json().catch(() => null)) as {
        is_playing?: unknown;
        item?: { name?: unknown; artists?: unknown; album?: { images?: unknown } | null } | null;
        device?: { name?: unknown } | null;
      } | null;
      if (!body) return null;
      const artists = Array.isArray(body.item?.artists)
        ? (body.item.artists as { name?: unknown }[]).map((a) => a?.name).filter((n): n is string => typeof n === 'string')
        : [];
      const images = Array.isArray(body.item?.album?.images)
        ? (body.item.album.images as { url?: unknown; width?: unknown }[]).filter((i) => typeof i?.url === 'string')
        : [];
      // La más pequeña basta para la miniatura; si no dicen el tamaño, se toma la última.
      const smallest = images.reduce<(typeof images)[number] | undefined>(
        (best, i) => (!best || (typeof i.width === 'number' && typeof best.width === 'number' ? i.width < best.width : true) ? i : best),
        undefined,
      );
      return {
        art: smallest?.url as string | undefined,
        isPlaying: body.is_playing === true,
        track: typeof body.item?.name === 'string' ? body.item.name : undefined,
        artists: artists.length ? artists.join(', ') : undefined,
        device: typeof body.device?.name === 'string' ? body.device.name : undefined,
      };
    },

    async pause(): Promise<void> {
      await call('PUT', '/me/player/pause');
    },

    async resume(): Promise<void> {
      await call('PUT', '/me/player/play');
    },

    async next(): Promise<void> {
      await call('POST', '/me/player/next');
    },

    async previous(): Promise<void> {
      await call('POST', '/me/player/previous');
    },

    /** Cierra la sesión pero conserva el Client ID. */
    disconnect(): void {
      write({ clientId: read().clientId });
    },

    /** Borra todo lo guardado de Spotify en este dispositivo. */
    forget(): void {
      write({});
    },
  };
}

export type Spotify = ReturnType<typeof createSpotify>;

function browserStorage(): KV {
  const memory = new Map<string, string>();
  const fallback: KV = {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => void memory.set(k, v),
    removeItem: (k) => void memory.delete(k),
  };
  try {
    return typeof localStorage === 'undefined' ? fallback : localStorage;
  } catch {
    return fallback;
  }
}

export const spotify = createSpotify({
  storage: browserStorage(),
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
});

/* ---------- Vuelta de Spotify al abrir la app ---------- */

export type Arrival =
  | { kind: 'connected' }
  | { kind: 'failed'; message: string }
  /** Spotify ha vuelto a otro navegador: hay que llevar el código a la app instalada. */
  | { kind: 'foreign'; code: string };

let arrival: Arrival | null = null;
const arrivalListeners = new Set<() => void>();
const setArrival = (next: Arrival | null) => {
  arrival = next;
  arrivalListeners.forEach((l) => l());
};

export const spotifyArrival = {
  subscribe(cb: () => void): () => void {
    arrivalListeners.add(cb);
    return () => arrivalListeners.delete(cb);
  },
  get: (): Arrival | null => arrival,
  clear: () => setArrival(null),
};

/**
 * Si la app se ha abierto con la vuelta de Spotify en la dirección, la recoge, limpia la
 * dirección y termina la conexión. Devuelve `true` si había algo que recoger.
 */
export function handleSpotifyCallback(client: Spotify = spotify): boolean {
  const cb = parseCallback(window.location.search);
  if (!cb) return false;
  // El código no debe quedarse en la dirección ni en el historial.
  window.history.replaceState(window.history.state, '', `${window.location.pathname}#/settings`);

  if (!client.ownsCallback(cb.state)) {
    if (cb.code) setArrival({ kind: 'foreign', code: cb.code });
    return true;
  }
  if (!cb.code) {
    client.cancelLogin();
    setArrival({ kind: 'failed', message: `Spotify no ha dado permiso (${cb.error ?? 'sin motivo'}).` });
    return true;
  }
  void client.completeLogin(cb.code).then(
    () => setArrival({ kind: 'connected' }),
    (e: unknown) => setArrival({ kind: 'failed', message: e instanceof Error ? e.message : String(e) }),
  );
  return true;
}
