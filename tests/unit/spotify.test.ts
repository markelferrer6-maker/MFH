import { describe, expect, it } from 'vitest';
import { challengeFor, createSpotify, parseCallback, randomString, redirectUriFor, SpotifyError, type KV } from '../../src/lib/spotify';

function memory(): KV & { dump(): string } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    dump: () => JSON.stringify([...m]),
  };
}

type Call = { url: string; method: string; body: string; auth: string | null };
type Reply = { status: number; body?: unknown };

/** Spotify simulado: responde lo que diga `handler` y anota cada llamada. */
function setup(handler: (call: Call) => Reply) {
  const calls: Call[] = [];
  const storage = memory();
  let now = 1_000_000;
  const client = createSpotify({
    storage,
    now: () => now,
    fetch: async (url, init) => {
      const call: Call = {
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : '',
        auth: new Headers(init?.headers).get('Authorization'),
      };
      calls.push(call);
      const { status, body } = handler(call);
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    },
  });
  return { client, calls, storage, advance: (ms: number) => (now += ms) };
}

const tokenReply = (n: number, withRefresh = true): Reply => ({
  status: 200,
  body: { access_token: `acceso-${n}`, expires_in: 3600, ...(withRefresh ? { refresh_token: `renovar-${n}` } : {}) },
});

async function connected(handler: (call: Call) => Reply) {
  let tokens = 0;
  const ctx = setup((call) => (call.url.includes('/api/token') ? tokenReply(++tokens) : handler(call)));
  ctx.client.setClientId('cliente');
  await ctx.client.beginLogin('https://ejemplo.test/app/');
  await ctx.client.completeLogin('codigo');
  ctx.calls.length = 0;
  return ctx;
}

describe('PKCE', () => {
  it('calcula el reto S256 del ejemplo del estándar (RFC 7636, apéndice B)', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('genera valores aleatorios válidos como verificador', () => {
    const a = randomString(64);
    expect(a).toMatch(/^[A-Za-z0-9\-._~]{64}$/);
    expect(randomString(64)).not.toBe(a);
  });
});

describe('dirección de retorno', () => {
  it('es la carpeta de la app, sin index.html ni lo que venga detrás', () => {
    expect(redirectUriFor({ origin: 'https://u.github.io', pathname: '/MFH/' })).toBe('https://u.github.io/MFH/');
    expect(redirectUriFor({ origin: 'https://u.github.io', pathname: '/Fitness/index.html' })).toBe('https://u.github.io/Fitness/');
  });

  it('reconoce la vuelta de Spotify y nada más', () => {
    expect(parseCallback('?code=abc&state=xyz')).toEqual({ code: 'abc', state: 'xyz', error: undefined });
    expect(parseCallback('?error=access_denied&state=xyz')).toEqual({ code: undefined, state: 'xyz', error: 'access_denied' });
    expect(parseCallback('?code=abc')).toBeNull();
    expect(parseCallback('')).toBeNull();
  });
});

describe('inicio de sesión', () => {
  it('pide permiso con el reto del verificador y lo canjea por los accesos', async () => {
    const { client, calls } = setup(() => tokenReply(1));
    client.setClientId('  cliente  ');
    const url = new URL(await client.beginLogin('https://ejemplo.test/app/'));
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(url.searchParams.get('client_id')).toBe('cliente');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('https://ejemplo.test/app/');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe('user-read-playback-state user-modify-playback-state');
    const state = url.searchParams.get('state')!;
    expect(client.ownsCallback(state)).toBe(true);
    expect(client.ownsCallback('otro')).toBe(false);
    expect(client.status()).toEqual({ clientId: 'cliente', connected: false, awaitingCode: true, expired: false });

    await client.completeLogin(' codigo ');
    const sent = new URLSearchParams(calls[0].body);
    expect(calls[0].url).toBe('https://accounts.spotify.com/api/token');
    expect(calls[0].method).toBe('POST');
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code')).toBe('codigo');
    expect(sent.get('client_id')).toBe('cliente');
    expect(sent.get('redirect_uri')).toBe('https://ejemplo.test/app/');
    // El reto enviado al pedir permiso corresponde al verificador que se canjea.
    expect(await challengeFor(sent.get('code_verifier')!)).toBe(url.searchParams.get('code_challenge'));
    expect(client.status()).toEqual({ clientId: 'cliente', connected: true, awaitingCode: false, expired: false });
  });

  it('muestra el motivo que da Spotify si rechaza el código y permite reintentar', async () => {
    const { client } = setup(() => ({ status: 400, body: { error: 'invalid_grant', error_description: 'Invalid authorization code' } }));
    client.setClientId('cliente');
    await client.beginLogin('https://ejemplo.test/app/');
    await expect(client.completeLogin('malo')).rejects.toThrow('Spotify respondió 400: invalid_grant · Invalid authorization code');
    expect(client.status()).toEqual({ clientId: 'cliente', connected: false, awaitingCode: true, expired: false });
  });

  it('no canjea nada sin un inicio de sesión a medias', async () => {
    const { client, calls } = setup(() => tokenReply(1));
    client.setClientId('cliente');
    await expect(client.completeLogin('codigo')).rejects.toThrow('No hay ningún inicio de sesión a medias');
    expect(calls).toHaveLength(0);
  });

  it('cambiar el Client ID cierra la sesión; desconectar lo conserva; olvidar lo borra todo', async () => {
    const { client, storage } = await connected(() => ({ status: 204 }));
    client.disconnect();
    expect(client.status()).toEqual({ clientId: 'cliente', connected: false, awaitingCode: false, expired: false });
    expect(storage.dump()).not.toContain('acceso-1');
    client.setClientId('otro');
    expect(client.status().clientId).toBe('otro');
    client.forget();
    expect(storage.dump()).toBe('[]');
  });

  it('avisa a quien esté suscrito cuando cambia el estado', async () => {
    const { client } = setup(() => tokenReply(1));
    let changes = 0;
    const stop = client.subscribe(() => changes++);
    const before = client.status();
    expect(client.status()).toBe(before);
    client.setClientId('cliente');
    expect(changes).toBe(1);
    expect(client.status()).not.toBe(before);
    stop();
    client.forget();
    expect(changes).toBe(1);
  });
});

describe('reproductor', () => {
  it('lee qué suena', async () => {
    const { client, calls } = await connected(() => ({
      status: 200,
      body: { is_playing: true, item: { name: 'Canción', artists: [{ name: 'Uno' }, { name: 'Dos' }] }, device: { name: 'iPhone' } },
    }));
    expect(await client.playback()).toEqual({ isPlaying: true, track: 'Canción', artists: 'Uno, Dos', device: 'iPhone', art: undefined });
    expect(calls[0]).toMatchObject({ url: 'https://api.spotify.com/v1/me/player', method: 'GET', auth: 'Bearer acceso-1' });
  });

  it('devuelve null si no hay ningún dispositivo activo', async () => {
    const { client } = await connected(() => ({ status: 204 }));
    expect(await client.playback()).toBeNull();
  });

  it('pausa, reanuda y cambia de canción', async () => {
    const { client, calls } = await connected(() => ({ status: 204 }));
    await client.pause();
    await client.resume();
    await client.next();
    await client.previous();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'PUT https://api.spotify.com/v1/me/player/pause',
      'PUT https://api.spotify.com/v1/me/player/play',
      'POST https://api.spotify.com/v1/me/player/next',
      'POST https://api.spotify.com/v1/me/player/previous',
    ]);
  });

  it('elige la carátula más pequeña', async () => {
    const { client } = await connected(() => ({
      status: 200,
      body: {
        is_playing: false,
        item: { name: 'Canción', album: { images: [{ url: 'https://img.test/640', width: 640 }, { url: 'https://img.test/64', width: 64 }, { url: 'https://img.test/300', width: 300 }] } },
      },
    }));
    expect((await client.playback())?.art).toBe('https://img.test/64');
  });

  it('enseña el mensaje de Spotify cuando rechaza una orden', async () => {
    const { client } = await connected(() => ({
      status: 403,
      body: { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } },
    }));
    const error = await client.pause().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SpotifyError);
    expect((error as SpotifyError).message).toBe('Spotify respondió 403: Player command failed: Premium required · PREMIUM_REQUIRED');
    // Un rechazo de la orden no cierra la sesión.
    expect(client.status().connected).toBe(true);
  });

  it('renueva el acceso caducado antes de llamar y conserva la renovación nueva', async () => {
    const { client, calls, advance } = await connected(() => ({ status: 204 }));
    advance(3600 * 1000);
    await client.pause();
    const sent = new URLSearchParams(calls[0].body);
    expect(calls[0].url).toBe('https://accounts.spotify.com/api/token');
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('renovar-1');
    expect(sent.get('client_id')).toBe('cliente');
    expect(calls[1].auth).toBe('Bearer acceso-2');

    advance(3600 * 1000);
    await client.pause();
    expect(new URLSearchParams(calls[2].body).get('refresh_token')).toBe('renovar-2');
  });

  it('si Spotify dice 401, renueva una vez y repite la orden', async () => {
    let first = true;
    const { client, calls } = await connected(() => {
      if (first) {
        first = false;
        return { status: 401, body: { error: { status: 401, message: 'The access token expired' } } };
      }
      return { status: 204 };
    });
    await client.pause();
    expect(calls.map((c) => c.auth)).toEqual(['Bearer acceso-1', null, 'Bearer acceso-2']);
  });

  it('si la renovación no trae otra, se sigue usando la anterior', async () => {
    let tokens = 0;
    const { client, calls, advance } = setup((call) =>
      call.url.includes('/api/token') ? tokenReply(++tokens, tokens === 1) : { status: 204 },
    );
    client.setClientId('cliente');
    await client.beginLogin('https://ejemplo.test/app/');
    await client.completeLogin('codigo');
    advance(3600 * 1000);
    await client.pause();
    advance(3600 * 1000);
    await client.pause();
    const refreshes = calls.filter((c) => c.body.includes('grant_type=refresh_token'));
    expect(refreshes.map((c) => new URLSearchParams(c.body).get('refresh_token'))).toEqual(['renovar-1', 'renovar-1']);
  });

  it('si Spotify rechaza la renovación, cierra la sesión y pide volver a conectar', async () => {
    let tokens = 0;
    const { client, advance } = setup((call) => {
      if (!call.url.includes('/api/token')) return { status: 204 };
      return ++tokens === 1 ? tokenReply(1) : { status: 400, body: { error: 'invalid_grant', error_description: 'Refresh token revoked' } };
    });
    client.setClientId('cliente');
    await client.beginLogin('https://ejemplo.test/app/');
    await client.completeLogin('codigo');
    advance(3600 * 1000);
    await expect(client.pause()).rejects.toThrow('invalid_grant · Refresh token revoked');
    expect(client.status()).toEqual({ clientId: 'cliente', connected: false, awaitingCode: false, expired: true });
    // Desconectar a propósito, o volver a conectar, quita el aviso de caducada.
    client.disconnect();
    expect(client.status().expired).toBe(false);
  });

  it('sin conexión no llama a Spotify', async () => {
    const { client, calls } = setup(() => ({ status: 204 }));
    await expect(client.pause()).rejects.toThrow('no hay conexión con Spotify');
    expect(calls).toHaveLength(0);
  });
});
